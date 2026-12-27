import 'server-only'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyManagedStockCustomer } from '@/lib/stock-managed-customer'
import { midtransConfigForMode } from '@/lib/midtrans'

import { z } from 'zod'
import { APPROVED_OFFERS } from '@/lib/plan-catalog'
import { safeStockPaymentRedirect } from '@/lib/stock-purchase-policy'
import { hostedHub } from '@/lib/wz05-hosted'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'

const invoiceSchema = z.object({
  invoiceId: z.uuid(),
  orderId: z.string().regex(/^WZ08-SUB-\d{4}-[A-F0-9]{8}-MON$/),
  mode: z.literal('sandbox'),
  amount: z.number().int().positive(),
  dispatch: z.boolean(),
  redirectUrl: z.string().nullable(),
})

export async function startManagedStockCheckout(input: {
  companyId: string
  instanceId: string
  planId: string
}, expected?: { subject: string; session: string }): Promise<{ ok: true; redirectUrl: string; orderId: string; invoiceId: string }
  | { ok: false; status: number; code?: 'renewal_seats' | 'pending' | 'denied' | 'unavailable'; error: string }> {
  const offer = APPROVED_OFFERS.find(o => o.platform === 'stock' && o.id === input.planId)
  if (!managedSandboxEnabled() || !offer) {
    return { ok: false, status: 503, code: 'unavailable', error: 'Pembayaran belum tersedia.' }
  }
  const client = await createClient()
  const actor = await verifyManagedStockCustomer(client).catch(() => null)
  if (!actor?.customer || !(Date.parse(actor.until) > Date.now()) ||
      (expected && (expected.subject !== actor.subject || expected.session !== actor.session))) {
    return { ok: false, status: 401, code: 'denied', error: 'Sesi Core tidak aktif. Masuk ulang lalu coba lagi.' }
  }
  const admin = createAdminClient()
  const dk = process.env.STOCK_DUITKU_SANDBOX === 'true'
    ? await import('@/lib/stock-duitku') : null
  if (dk && !((input.planId === dk.basicId && offer.price === 149000) || (input.planId === dk.proId && offer.price === 359000))) return { ok: false, status: 403, code: 'denied', error: 'Paket tidak tersedia.' }
  const api = dk?.duitkuSandbox()
  const committed = await admin.rpc(api ? 'stock_dk_start' : 'core_v2_billing_start_sandbox', {
    ...(api ? { p_merchant: api.merchant } : {}),
    p_actor: actor.subject, p_session: actor.session, p_auth_until: actor.until,
    p_company: input.companyId, p_plan: input.planId, p_reservation: input.instanceId,
  })
  if (committed.error) {
    const message = committed.error.message ?? ''
    if (message.includes('STOCK_TIER_RENEWAL_SEATS')) {
      return { ok: false, status: 409, code: 'renewal_seats', error: 'Jumlah operator aktif atau undangan melebihi batas paket Basic.' }
    }
    if (message.includes('STOCK_OPEN_INVOICE_CONFLICT')) {
      return { ok: false, status: 409, code: 'pending', error: 'Masih ada tagihan terbuka. Selesaikan atau tunggu kedaluwarsa di halaman Tagihan.' }
    }
    return { ok: false, status: 409, code: 'unavailable', error: 'Tagihan belum dapat dibuat. Periksa tagihan yang masih terbuka.' }
  }
  const parsed = invoiceSchema.safeParse(committed.data)
  if (!parsed.success || parsed.data.amount !== offer.price) {
    return { ok: false, status: 503, error: 'Tagihan tidak lengkap. Coba lagi atau hubungi bantuan.' }
  }
  const { invoiceId, orderId, amount, dispatch, redirectUrl } = parsed.data
  const uncertain = { ok: false, status: 503, error: 'Hasil pembayaran belum dapat dipastikan. Periksa Tagihan sebelum mencoba lagi.' } as const
  if (api) {
    if (redirectUrl !== null) return uncertain
    try {
      let reference = committed.data.reference
      if (dispatch) {
        if (reference !== null) return uncertain
        const identity = await client.auth.getUser()
        const user = identity.data.user
        if (identity.error || !user?.email || user.id !== actor.subject) return uncertain
        reference = await api.create('DK-' + orderId, user.email, amount)
        const saved = await admin.rpc('stock_dk_save', {
          p_id: invoiceId, p_merchant: api.merchant, p_reference: reference,
        })
        if (saved.error || saved.data?.reference !== reference) return uncertain
      }
      return { ok: true, redirectUrl: api.redirect(reference), orderId, invoiceId }
    } catch { return uncertain }
  }
  if (!dispatch) {
    const saved = safeStockPaymentRedirect(redirectUrl, 'sandbox')
    return saved ? { ok: true, redirectUrl: saved, orderId, invoiceId } : uncertain
  }
  if (redirectUrl !== null) return uncertain

  const { serverKey, snapApiUrl } = midtransConfigForMode('sandbox')
  const snapPayload = {
    transaction_details: { order_id: orderId, gross_amount: amount },
    item_details: [{ id: 'stock-managed-subscription', price: amount, quantity: 1, name: 'Langganan Webzoka Business' }],
    callbacks: { finish: hostedHub + '/hub/account?view=billing' },
    expiry: { unit: 'minutes', duration: 30 },
  }
  try {
    const response = await fetch(snapApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`,
        'X-Override-Notification': hostedHub + '/api/billing/webhook',
      },
      redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store',
      body: JSON.stringify(snapPayload),
    })
    if (!response.ok) return uncertain
    const target = safeStockPaymentRedirect((await response.json())?.redirect_url, 'sandbox')
    if (!target) return uncertain
    const saved = await admin.rpc('core_v2_billing_save_redirect', {
      p_invoice: invoiceId, p_order: orderId, p_redirect: target,
    })
    if (saved.error || saved.data !== true) return uncertain
    return { ok: true, redirectUrl: target, orderId, invoiceId }
  } catch {
    return uncertain
  }
}
