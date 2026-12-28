import 'server-only'

import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { APPROVED_OFFERS, BASIC_PRO_VERSION } from '@/lib/plan-catalog'
import { STOCK_E1_APP_ORIGIN } from '@/lib/e1-realm'
import { hostedBasicEnabled } from '@/lib/wz05-hosted'
import { STOCK_PAID_BILLING_RUNTIME_ENABLED } from '@/lib/stock-purchase-policy'
import { sendOpsAlert } from '@/lib/ops-alert'

const uuid = z.uuid()
const date = z.iso.datetime({ offset: true })
const payloadSchema = z.object({
  kind: z.literal('stock_paid_activation_v1'), invoiceId: uuid, deliveryId: uuid,
  companyId: uuid, reservationId: uuid, coreTenantId: uuid, coreSubject: uuid,
  stockTenantId: uuid, stockSubject: uuid, profileId: uuid, stockAuditEventId: uuid,
  planId: uuid, offerVersion: z.literal(BASIC_PRO_VERSION), publicTier: z.enum(['basic', 'pro']),
  planDisplayName: z.enum(['Basic', 'Pro']), planTier: z.enum(['starter', 'growth']),
  features: z.array(z.string()), maxActiveUsers: z.number().int().positive(),
  amount: z.number().int().positive(), mode: z.enum(['sandbox', 'production']), expiresAt: date, validUntil: date,
}).strict()
const receiptSchema = z.object({ status: z.literal('active'), invoiceId: uuid, deliveryId: uuid,
  companyId: uuid, stockTenantId: uuid, profileId: uuid }).strict()

export type StockActivationDelivery = 'closed' | 'not_applicable' | 'pending' | 'active'

function managedCore() {
  return process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co'
}

async function withinActivationBudget<T>(work: () => PromiseLike<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) throw new Error('ACTIVATION_BUDGET_EXHAUSTED')
  const signal = AbortSignal.timeout(remaining)
  return new Promise<T>((resolve, reject) => {
    const expired = () => reject(new Error('ACTIVATION_BUDGET_EXHAUSTED'))
    signal.addEventListener('abort', expired, { once: true })
    Promise.resolve().then(work).then(value => {
      signal.removeEventListener('abort', expired); resolve(value)
    }, error => { signal.removeEventListener('abort', expired); reject(error) })
  })
}

/** Only committed Core outbox state is signed. No caller supplies an activation
 * tuple, price, recipient URL, or entitlement. Delivery is safe to retry. */
export async function deliverStockPaidActivation(tenantId: string, expectedInvoiceId?: string): Promise<StockActivationDelivery> {
  // Retries read the same persisted invoice/outbox. They never create a payment.
  // Leave time for the caller's remaining work within the existing function budget.
  const deadline = Date.now() + 24_000
  for (let attempt = 0; attempt < 3 && Date.now() < deadline; attempt++) {
    const result = await attemptStockPaidActivation(tenantId, deadline, expectedInvoiceId)
    if (result !== 'pending') return result
  }
  await sendOpsAlert({
    key: `activation_pending:${expectedInvoiceId ?? tenantId}`,
    subject: 'Aktivasi Webzoka Business masih pending setelah 3 percobaan',
    severity: 'critical',
    details: { tenantId, invoiceId: expectedInvoiceId ?? null, attempts: 3 },
  })
  return 'pending'
}

async function attemptStockPaidActivation(tenantId: string, deadline: number, expectedInvoiceId?: string): Promise<StockActivationDelivery> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED) return 'closed'
  if (!uuid.safeParse(tenantId).success) return 'pending'
  const secret = process.env.BILLING_SYNC_SECRET
  if (!secret || secret.length < 32) return 'pending'
  try {
    const admin = createAdminClient()
    const managed = managedCore()
    const claim = managed ? 'wz08_managed_stock_billing_claim_activation' : 'stock_billing_claim_activation'
    const claimed = await withinActivationBudget(() => admin.rpc(claim, { p_tenant: tenantId }), deadline)
    if (claimed.error) return 'pending'
    if (claimed.data === null) return 'not_applicable'
    const parsed = payloadSchema.safeParse(claimed.data)
    if (!parsed.success) return 'pending'
    const payload = parsed.data
    // The workspace outbox can advance between the invoice recheck and a claim.
    if (expectedInvoiceId !== undefined && payload.invoiceId !== expectedInvoiceId) return 'not_applicable'
    const identity = await withinActivationBudget(() => admin.auth.admin.getUserById(payload.coreSubject), deadline)
    const user = identity.data.user as (typeof identity.data.user & { deleted_at?: string | null; banned_until?: string | null })
    if (identity.error || !user || user.id !== payload.coreSubject || user.is_anonymous !== false ||
        !user.email_confirmed_at || user.deleted_at || (user.banned_until && !(Date.parse(user.banned_until) <= Date.now()))) return 'pending'
    const offer = APPROVED_OFFERS.find(row => row.platform === 'stock' && row.id === payload.planId)
    if (!offer || payload.coreTenantId !== tenantId || payload.publicTier !== offer.publicTier ||
        payload.planDisplayName !== offer.name || payload.planTier !== offer.contract.portal_tier ||
        payload.amount !== offer.price || payload.maxActiveUsers !== offer.contract.max_active_users ||
        payload.features.length !== offer.contract.features.length ||
        !offer.contract.features.every(feature => payload.features.includes(feature)) ||
        Date.parse(payload.expiresAt) <= Date.now() || Date.parse(payload.validUntil) <= Date.now() ||
        Date.parse(payload.validUntil) > Date.now() + 30_000) return 'pending'
    const receipt = await postActivation(payload, STOCK_E1_APP_ORIGIN, secret, deadline)
    if (!receipt) return 'pending'
    const ack = managed ? 'wz08_managed_stock_billing_ack_activation' : 'stock_billing_ack_activation'
    const acknowledged = await withinActivationBudget(() => admin.rpc(ack, { p_invoice: payload.invoiceId, p_receipt: receipt }), deadline)
    return !acknowledged.error && acknowledged.data === true ? 'active' : 'pending'
  } catch { return 'pending' }
}

async function postActivation(payload: z.infer<typeof payloadSchema>, origin: string, secret: string, deadline: number) {
  const body = JSON.stringify(payload)
  const timestamp = String(Date.now())
  const nonce = randomBytes(16).toString('hex')
  const signature = createHmac('sha256', secret).update(`${timestamp}\n${nonce}\n${body}`).digest('hex')
  const remaining = deadline - Date.now()
  if (remaining <= 0) return null
  const response = await fetch(`${origin}/api/billing/activate`, {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(Math.min(8000, remaining)),
    headers: { 'Content-Type': 'application/json', 'x-ja-timestamp': timestamp, 'x-ja-nonce': nonce, 'x-ja-signature': signature },
    body,
  })
  if (response.status !== 200 || response.redirected || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const receipt = receiptSchema.safeParse(await withinActivationBudget(() => response.json(), deadline))
  return receipt.success && receipt.data.invoiceId === payload.invoiceId && receipt.data.deliveryId === payload.deliveryId &&
    receipt.data.companyId === payload.companyId && receipt.data.stockTenantId === payload.stockTenantId &&
    receipt.data.profileId === payload.profileId ? receipt.data : null
}

export async function deliverWz05PaidActivation(invoiceId: string): Promise<void> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED || !uuid.safeParse(invoiceId).success) return
  const { executeWz05CoreOperation, wz05CorePreparationEnabled } = await import('@/lib/wz05-core-transport')
  const { wz05TrialOffer, wz06RenewalRuntime } = await import('@/lib/wz05-trial-offer')
  const renewal = wz06RenewalRuntime()
  const hosted = hostedBasicEnabled()
  const secret = hosted ? process.env.BILLING_SYNC_SECRET : process.env.WZ05_BILLING_SYNC_SECRET
  if (!wz05CorePreparationEnabled() || !secret || (hosted ? secret.length < 32 : !/^[a-f0-9]{64}$/.test(secret))) return
  const deadline = Date.now() + 18_000
  for (let attempt = 0; attempt < 2 && Date.now() < deadline; attempt++) {
    try {
      const claim = await executeWz05CoreOperation(renewal ? 'claimRenewalActivation' : 'claimActivation', [invoiceId])
      if (claim.error) continue
      if (claim.data === null) return
      const payload = payloadSchema.parse(claim.data)
      const offer = wz05TrialOffer(renewal ? payload.publicTier : undefined)
      if (!offer || payload.invoiceId !== invoiceId || payload.mode !== 'sandbox' || payload.planId !== offer.id ||
          payload.publicTier !== offer.publicTier || payload.planDisplayName !== offer.name ||
          payload.planTier !== offer.contract.portal_tier || payload.amount !== offer.price ||
          payload.maxActiveUsers !== offer.contract.max_active_users ||
          payload.features.length !== offer.contract.features.length ||
          !offer.contract.features.every(feature => payload.features.includes(feature)) ||
          Date.parse(payload.expiresAt) <= Date.now() || Date.parse(payload.validUntil) <= Date.now() ||
          Date.parse(payload.validUntil) > Date.now() + 30_000) return
      if (hosted && (!hostedBasicEnabled() || payload.publicTier !== 'basic')) return
      const receipt = await postActivation(payload, hosted ? STOCK_E1_APP_ORIGIN : 'http://localhost:3100', secret, deadline)
      if (!receipt) continue
      const acknowledged = await executeWz05CoreOperation(renewal ? 'ackRenewalActivation' : 'acknowledgeActivation', [invoiceId, JSON.stringify(receipt)])
      if (!acknowledged.error && acknowledged.data === true) return
    } catch { /* Retry only delivery for the same persisted invoice. */ }
  }
}

/** Reuse the existing authenticated lifecycle cron; no additional scheduler. */
export async function reconcileStockPaidActivations(): Promise<void> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED) return
  try {
    const pending = await createAdminClient().rpc(managedCore()
      ? 'wz08_managed_stock_billing_pending_tenants' : 'stock_billing_pending_tenants')
    const rows = z.array(uuid).max(50).safeParse(pending.data)
    if (pending.error || !rows.success) return
    // Keep a bounded number of HTTP/DB operations in flight.
    for (let index = 0; index < rows.data.length; index += 5) {
      await Promise.all(rows.data.slice(index, index + 5).map(tenantId => deliverStockPaidActivation(tenantId)))
    }
  } catch { /* A later lifecycle run retries the persisted outbox. */ }
}
