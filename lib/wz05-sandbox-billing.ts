import 'server-only'

import { z } from 'zod'
import { isRetainedDevSandboxOrder, sandboxNotificationHeaders } from '@/lib/billing-sandbox-uat'
import { midtransConfigForMode, verifyMidtransSignature } from '@/lib/midtrans'
import { readVerifiedMidtransPayment } from '@/lib/midtrans-payment'
import { safeStockPaymentRedirect } from '@/lib/stock-purchase-policy'
import { executeWz05CoreOperation, wz05CorePreparationEnabled } from '@/lib/wz05-core-transport'
import { wz05TrialOffer, wz06OrderId, wz06RenewalRuntime } from '@/lib/wz05-trial-offer'
import { hostedBasicEnabled, hostedHub } from '@/lib/wz05-hosted'

const paymentMinutes = 20
const reserve = z.discriminatedUnion('state', [
  z.object({ state: z.literal('reserved'), invoiceId: z.uuid(), orderId: z.string(), amount: z.number().int().positive(),
    companyName: z.string().min(2).max(100) }).strict(),
  z.object({ state: z.literal('checkout'), redirectUrl: z.string() }).strict(),
  z.object({ state: z.literal('pending') }).strict(),
  z.object({ state: z.literal('paid') }).strict(),
])
const invoice = z.object({ midtrans_order_id: z.string(), midtrans_mode: z.literal('sandbox'), amount: z.number().int().positive() }).strict()
const recorded = z.object({ state: z.enum(['paid','pending','expired','failed']), invoiceId: z.uuid().optional() }).strict()

function notificationHeaders() {
  if (!wz05CorePreparationEnabled()) throw new Error('WZ05_SANDBOX_REALM_DENIED')
  return sandboxNotificationHeaders(true)
}

export function wz05SandboxCheckoutAvailable() {
  if (process.env.WZ05_RECOVERY_ONLY === 'true' || !wz05TrialOffer()) return false
  try {
    const until = Date.parse(process.env.WZ05_SANDBOX_UNTIL ?? '')
    notificationHeaders()
    return until > Date.now() + (paymentMinutes + 1) * 60_000
  } catch { return false }
}

/** Only the first committed reservation permits one gateway POST. An unknown
 * response consumes that dispatch slot and returns the same pending order. */
export async function startWz05SandboxCheckout(args: { subject: string; session: string; until: string; companyId: string; planId: string }) {
  const renewal = wz06RenewalRuntime()
  const offer = renewal ? [wz05TrialOffer('basic'), wz05TrialOffer('pro')].find(item => item?.id === args.planId) : wz05TrialOffer()
  if (!offer || args.planId !== offer.id || !wz05SandboxCheckoutAvailable()) return { status: 'closed' as const }
  const amount = offer.price
  try {
    const operation = renewal ? 'claimRenewal' : offer.publicTier === 'basic' ? 'claimOrder' : 'claimProOrder'
    const params = [args.subject, args.session, args.until, args.companyId]
    if (renewal) params.push(offer.id)
    const { data, error } = await executeWz05CoreOperation(operation, params)
    const result = reserve.safeParse(data)
    if (error || !result.success) return { status: 'unavailable' as const }
    const order = result.data
    if (order.state === 'paid' || order.state === 'pending') return { status: order.state }
    if (order.state === 'checkout') {
      const redirectUrl = safeStockPaymentRedirect(order.redirectUrl, 'sandbox')
      return redirectUrl ? { status: 'checkout' as const, redirectUrl } : { status: 'pending' as const }
    }
    if (order.amount !== amount || !(renewal ? wz06OrderId(order.orderId) : isRetainedDevSandboxOrder(order.orderId, 'sandbox')) ||
        !wz05SandboxCheckoutAvailable()) return { status: 'pending' as const }
    const { serverKey, snapApiUrl } = midtransConfigForMode('sandbox')
    const response = await fetch(snapApiUrl, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(serverKey + ':').toString('base64')}`,
        ...notificationHeaders() },
      body: JSON.stringify({
        transaction_details: { order_id: order.orderId, gross_amount: amount },
        item_details: [{ id: `stock-${offer.contract.portal_tier}-monthly`, price: amount, quantity: 1,
          name: `Langganan ${offer.name} (Bulanan) — Webzoka` }],
        customer_details: { first_name: order.companyName },
        callbacks: { finish: hostedBasicEnabled() ? hostedHub + '/account?view=billing' : 'http://localhost:3000/hub/account?view=billing' },
        enabled_payments: ['bca_va'], expiry: { unit: 'minutes', duration: paymentMinutes },
      }),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return { status: 'pending' as const }
    }
    const payload: unknown = await response.json()
    const redirectUrl = payload && typeof payload === 'object' && 'token' in payload && typeof payload.token === 'string' &&
      'redirect_url' in payload ? safeStockPaymentRedirect(payload.redirect_url, 'sandbox') : null
    if (!redirectUrl) return { status: 'pending' as const }
    const saved = await executeWz05CoreOperation(renewal ? 'saveRenewalCheckout' : 'saveCheckout', [order.orderId, redirectUrl])
    return saved.error || saved.data !== true ? { status: 'pending' as const } : { status: 'checkout' as const, redirectUrl }
  } catch { return { status: 'pending' as const } }
}

export async function recordWz05SandboxNotification(input: { orderId: string; statusCode: string; grossAmount: string; signatureKey: string }) {
  if (process.env.WZ05_RECOVERY_ONLY === 'true') return { state: 'ignored' as const }
  notificationHeaders()
  if (wz06RenewalRuntime()) {
    const signatureSecret = process.env.WZ05_SANDBOX_SIGNATURE_SECRET?.trim() ?? ''
    if (!wz06OrderId(input.orderId) || !/^(149000|359000)([.]00)?$/.test(input.grossAmount) ||
        !verifyMidtransSignature({ ...input, mode: 'sandbox', signatureSecret })) return { state: 'ignored' as const }
    const lookup = await executeWz05CoreOperation('renewalOrder', [input.orderId])
    if (lookup.error) throw new Error('WZ06_INVOICE_UNAVAILABLE')
    if (lookup.data === null || invoice.parse(lookup.data).amount !== Number(input.grossAmount)) return { state: 'ignored' as const }
    return confirmRenewalStatus(lookup.data, input.orderId)
  }
  const offer = wz05TrialOffer()
  const signatureSecret = process.env.WZ05_SANDBOX_SIGNATURE_SECRET?.trim() ?? ''
  if (!offer || !isRetainedDevSandboxOrder(input.orderId, 'sandbox') ||
      ![String(offer.price), offer.price + '.00'].includes(input.grossAmount)) {
    console.warn('stock_webhook:unexpected_order_or_amount')
    return { state: 'ignored' as const }
  }
  if (!verifyMidtransSignature({ ...input, mode: 'sandbox', signatureSecret: hostedBasicEnabled() ? undefined : signatureSecret })) {
    console.warn('stock_webhook:invalid_signature')
    return { state: 'ignored' as const }
  }
  const lookup = await executeWz05CoreOperation('invoice', [input.orderId])
  if (lookup.error) throw new Error('WZ05_SANDBOX_INVOICE_UNAVAILABLE')
  if (lookup.data === null && hostedBasicEnabled()) return checkClosedInvoice('closedOrder', [input.orderId])
  if (lookup.data === null) return { state: 'ignored' as const }
  return confirmProviderStatus(lookup.data, offer.price, input.orderId)
}

/** Reconcile an existing invoice after the caller proves current Hub ownership. */
export async function refreshWz05SandboxInvoice(invoiceId: string, companyId: string, ownerId: string) {
  notificationHeaders()
  if (wz06RenewalRuntime()) {
    const lookup = await executeWz05CoreOperation('ownedRenewalOrder', [invoiceId, companyId, ownerId])
    if (lookup.error) throw new Error('WZ06_INVOICE_UNAVAILABLE')
    return lookup.data === null ? { state: 'ignored' as const } : confirmRenewalStatus(lookup.data)
  }
  const offer = wz05TrialOffer()
  if (!offer) return { state: 'ignored' as const }
  const lookup = await executeWz05CoreOperation('ownedInvoice', [invoiceId, companyId, ownerId])
  if (lookup.error) throw new Error('WZ05_SANDBOX_INVOICE_UNAVAILABLE')
  if (lookup.data === null && hostedBasicEnabled()) return checkClosedInvoice('closedOwned', [invoiceId, companyId, ownerId])
  if (lookup.data === null) return { state: 'ignored' as const }
  return confirmProviderStatus(lookup.data, offer.price)
}

async function confirmRenewalStatus(data: unknown, expectedOrder?: string) {
  const row = invoice.parse(data)
  if (!wz06OrderId(row.midtrans_order_id) || ![149000, 359000].includes(row.amount) ||
      (expectedOrder !== undefined && row.midtrans_order_id !== expectedOrder)) throw new Error('WZ06_INVOICE_MISMATCH')
  const verified = await readVerifiedMidtransPayment(row)
  const channels = verified.data.va_numbers
  const bank = Array.isArray(channels) && channels.length === 1 && channels[0]?.bank === 'bca'
  if (verified.mode !== 'sandbox' || verified.amount !== row.amount ||
      (!verified.paid && !verified.pending && !verified.failed) || (verified.paid && verified.status !== 'settlement') ||
      ((verified.paid || verified.pending) && (verified.paymentType !== 'bank_transfer' || !bank))) {
    throw new Error('WZ06_STATUS_MISMATCH')
  }
  const saved = await executeWz05CoreOperation('recordRenewal', [row.midtrans_order_id, JSON.stringify(verified.data)])
  if (saved.error) throw new Error('WZ06_SETTLEMENT_UNAVAILABLE')
  return recorded.parse(saved.data)
}

async function checkClosedInvoice(operation: 'closedOrder' | 'closedOwned', args: string[]) {
  const lookup = await executeWz05CoreOperation(operation, args)
  if (lookup.error) throw new Error('WZ05_RECONCILIATION_UNAVAILABLE')
  if (lookup.data === null) return { state: 'ignored' as const }
  return confirmProviderStatus(lookup.data, 149000, operation === 'closedOrder' ? args[0] : undefined, true)
}

async function confirmProviderStatus(data: unknown, amount: number, expectedOrder?: string, closed = false) {
  const row = invoice.parse(data)
  if (row.amount !== amount || !isRetainedDevSandboxOrder(row.midtrans_order_id, row.midtrans_mode) ||
      (expectedOrder !== undefined && row.midtrans_order_id !== expectedOrder)) throw new Error('WZ05_SANDBOX_INVOICE_MISMATCH')
  const verified = await readVerifiedMidtransPayment(row)
  const channels = verified.data.va_numbers
  const bank = Array.isArray(channels) && channels.length === 1 && channels[0]?.bank === 'bca'
  const transaction = z.uuid().parse(verified.data.transaction_id)
  if (verified.mode !== 'sandbox' || verified.amount !== amount ||
      (!verified.paid && !verified.pending && !verified.failed) ||
      (verified.paid && verified.status !== 'settlement') ||
      ((verified.paid || verified.pending) && (verified.paymentType !== 'bank_transfer' || !bank))) {
    throw new Error('WZ05_SANDBOX_STATUS_MISMATCH')
  }
  if (closed) {
    if (!verified.paid) return { state: 'ignored' as const }
    const event = await executeWz05CoreOperation('reconcileClosed', [row.midtrans_order_id, transaction])
    if (event.error) throw new Error('WZ05_RECONCILIATION_UNAVAILABLE')
    return z.object({ state: z.literal('reconciliation') }).strict().parse(event.data)
  }
  const saved = await executeWz05CoreOperation('recordPayment', [row.midtrans_order_id, verified.status, transaction, amount])
  if (saved.error) throw new Error('WZ05_SANDBOX_SETTLEMENT_UNAVAILABLE')
  return recorded.parse(saved.data)
}
