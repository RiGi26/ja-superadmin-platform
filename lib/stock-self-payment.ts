import 'server-only'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { readCatalogPlans } from '@/lib/plan-catalog-server'
import { approvedOffer, purchaseError } from '@/lib/plan-catalog'
import { stockPriceQuotes } from '@/lib/stock-price-quotes'
import { selfServiceChange } from '@/lib/billing'
import { issueStockBillingAuthority } from '@/lib/stock-billing-authority'
import { sandboxPurchaseAllowed } from '@/lib/billing-sandbox-uat'
import { STOCK_PAID_BILLING_RUNTIME_ENABLED, STOCK_BASIC_PLAN_ID, STOCK_PRO_PLAN_ID, stockPurchaseAvailable, stockPlanId, stockCompanyId, safeStockPaymentRedirect } from '@/lib/stock-purchase-policy'
export { STOCK_BASIC_PLAN_ID, STOCK_PRO_PLAN_ID }
import { STOCK_MEMBERSHIP_PREPARATION_ENABLED } from '@/lib/stock-membership-protocol'
import { stockMembershipPurchaseReady } from '@/lib/stock-membership-purchase'
import { wz05TrialOffer, wz06RenewalRuntime } from '@/lib/wz05-trial-offer'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'

const uuid = z.uuid()
const date = z.iso.datetime({ offset: true })
const invoice = z.object({ id: uuid, planId: uuid, amount: z.number().int().positive(),
  status: z.enum(['unpaid', 'awaiting_payment', 'paid', 'failed', 'expired']),
  createdAt: date, paidAt: date.nullable() }).strict()
export const stockBillingWorkspace = z.object({
  companyId: uuid, companyName: z.string().min(2).max(100), reservationId: uuid,
  coreTenantId: uuid, ownerId: uuid, stockTenantId: uuid.nullable(),
  // The installed reader predates the workspace successor and omits this field.
  accessProtocol: z.enum(['legacy', 'membership']).optional(),
  activation: z.enum(['not_started', 'pending', 'active', 'suspended']),
  hasPaidContract: z.boolean(),
  activeSeatsUsed: z.number().int().nonnegative().optional(),
  subscription: z.object({
    planId: uuid,
    status: z.string(),
    expiresAt: date.nullable(),
    scheduledPlanId: uuid.nullable().optional(),
    scheduledPlanSetAt: date.nullable().optional(),
  }).strict().nullable(),
  invoices: z.array(invoice).max(20),
}).strict()
export type StockBillingWorkspace = z.infer<typeof stockBillingWorkspace>
export type StockBillingAccount = { status: 'ready'; workspaces: StockBillingWorkspace[] }
  | { status: 'unavailable'; workspaces: [] }

const intent = z.object({ planId: uuid, companyId: uuid.nullable(), reservationId: uuid.nullable(), commandId: uuid }).strict()

async function verifyBuyer(client: Awaited<ReturnType<typeof createClient>>) {
  if (!managedSandboxEnabled()) return verifyNativeCoreSession(client)
  const { verifyManagedStockCustomer } = await import('@/lib/stock-managed-customer')
  return verifyManagedStockCustomer(client)
}

async function authenticate() {
  const client = await createClient()
  const actor = await verifyBuyer(client)
  if (!actor.customer || Date.parse(actor.until) <= Date.now()) throw new Error('CURRENT_CUSTOMER_REQUIRED')
  return { client, actor }
}

async function readOwned(client: Awaited<ReturnType<typeof createClient>>, owner: string) {
  const managed = managedSandboxEnabled()
  const result = await client.rpc(managed ? 'core_v2_stock_owned_workspaces' : 'stock_billing_owned_workspaces')
  if (result.error) throw new Error('BILLING_CONTEXT_UNAVAILABLE')
  const rows = z.array(stockBillingWorkspace).max(20).parse(result.data)
  if (rows.some(row => row.ownerId !== owner) || new Set(rows.map(row => row.companyId)).size !== rows.length) {
    throw new Error('BILLING_CONTEXT_MISMATCH')
  }
  if (managed || !wz06RenewalRuntime()) return rows
  const lifecycle = await client.rpc('wz06_read_renewal_workspaces').abortSignal(AbortSignal.timeout(2500))
  if (lifecycle.error) throw new Error('WZ06_BILLING_CONTEXT_UNAVAILABLE')
  const renewable = z.array(stockBillingWorkspace).max(2).parse(lifecycle.data)
  if (new Set(renewable.map(row => row.companyId)).size !== renewable.length || renewable.some(candidate => !rows.some(row =>
    candidate.companyId === row.companyId && candidate.ownerId === owner && candidate.reservationId === row.reservationId &&
    candidate.coreTenantId === row.coreTenantId && candidate.stockTenantId === row.stockTenantId &&
    candidate.subscription?.planId === row.subscription?.planId))) throw new Error('WZ06_BILLING_CONTEXT_MISMATCH')
  return rows.map(row => renewable.find(candidate => candidate.companyId === row.companyId) ?? row)
}

export async function readStockBillingAccount(): Promise<StockBillingAccount> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED) return { status: 'unavailable', workspaces: [] }
  try {
    const { client, actor } = await authenticate()
    const workspaces = await readOwned(client, actor.subject)
    const latest = await verifyBuyer(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session) throw new Error('AUTH_CHANGED')
    return { status: 'ready', workspaces }
  } catch { return { status: 'unavailable', workspaces: [] } }
}

export async function readStockBillingInvoice(company: string, invoiceId: string) {
  const companyId = stockCompanyId(company)
  const id = uuid.safeParse(invoiceId)
  if (!companyId || !id.success) return null

  const billing = await readStockBillingAccount()
  const workspace = billing.workspaces.find(row => row.companyId === companyId)
  const invoice = workspace?.invoices.find(row => row.id === id.data.toLowerCase())
  return workspace && invoice ? { companyName: workspace.companyName, invoice } : null
}

export async function readStockPurchaseIntent(company?: string | null) {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED) return null
  try {
    const { client } = await authenticate()
    if (company != null && !stockCompanyId(company)) return null
    const managed = managedSandboxEnabled()
    const result = company === undefined ? await client.rpc(managed ? 'core_v2_stock_read_intent' : 'stock_billing_read_intent')
      : await client.rpc(managed ? 'core_v2_stock_read_workspace_intent' : 'stock_billing_read_workspace_intent', { p_company: company })
    const parsed = intent.safeParse(result.data)
    return !result.error && parsed.success && stockPlanId(parsed.data.planId) &&
      (company === undefined || parsed.data.companyId === company) ? parsed.data : null
  } catch { return null }
}

export async function readStockPurchaseOffers(company?: string, plan?: string) {
  const rows = await readCatalogPlans('stock')
  const quote = rows ? stockPriceQuotes(rows) : null
  if (!quote) return null
  if (process.env.STOCK_DUITKU_SANDBOX === 'true') {
    const enabled = managedSandboxEnabled()
    return { ...quote, plans: quote.plans,
      salesEnabled: enabled && STOCK_PAID_BILLING_RUNTIME_ENABLED, sandbox: enabled }
  }
  if (managedSandboxEnabled()) return { ...quote, salesEnabled: STOCK_PAID_BILLING_RUNTIME_ENABLED, sandbox: true }
  const retainedDev = process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co'
  const trialOffer = retainedDev ? wz05TrialOffer() : undefined
  const closedQuote = retainedDev
    ? { ...quote, salesEnabled: false, preparationPlanId: trialOffer?.id ?? null }
    : { ...quote, salesEnabled: false }
  if (retainedDev && (!company || !trialOffer)) return closedQuote
  if (!retainedDev && stockPurchaseAvailable(quote.salesEnabled)) return { ...quote, salesEnabled: true }
  if (STOCK_PAID_BILLING_RUNTIME_ENABLED && company && stockCompanyId(company)) {
    const selectedPlan = plan === undefined ? null : stockPlanId(plan)
    if (plan !== undefined && !selectedPlan) return closedQuote
    try {
      const { client, actor } = await authenticate()
      const owned = (await readOwned(client, actor.subject)).find(row => row.companyId === company)
      if (retainedDev) {
        const { wz05SandboxCheckoutAvailable } = await import('@/lib/wz05-sandbox-billing')
        if (wz06RenewalRuntime() && owned?.hasPaidContract && owned.subscription?.planId === selectedPlan) {
          return { ...quote, salesEnabled: false, sandbox: wz05SandboxCheckoutAvailable(), preparationPlanId: null }
        }
        if (!owned || !trialOffer || selectedPlan !== trialOffer.id || !wz05SandboxCheckoutAvailable()) return closedQuote
        const readinessRpc = trialOffer.publicTier === 'basic' ? 'wz05_basic_payment_ready' : 'wz05_pro_payment_ready'
        const readiness = await client.rpc(readinessRpc, { p_company: company })
          .abortSignal(AbortSignal.timeout(2500))
        return !readiness.error && readiness.data === true
          ? { ...quote, salesEnabled: true, sandbox: true, preparationPlanId: trialOffer.id } : closedQuote
      }
      const approved = rows!.filter(row => approvedOffer(row)?.platform === 'stock')
      const selected = selectedPlan ? approved.filter(row => row.id === selectedPlan) : approved
      if (owned && approved.length === 2 && selected.length > 0 &&
        (await Promise.all(selected.map(row => sandboxPurchaseAllowed(row, owned.coreTenantId)))).every(Boolean)) {
        return { ...quote, salesEnabled: true, sandbox: true }
      }
    } catch { /* Public offers stay closed without exact sandbox scope. */ }
  }
  return closedQuote
}

/** Store only this authenticated customer's package choice across native SSO.
 * The intent never grants business ownership, payment, or portal access. */
export async function rememberStockPurchase(plan: unknown, company?: unknown) {
  const planId = stockPlanId(plan)
  const companyId = company === undefined || company === '' ? null : stockCompanyId(company)
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED || !planId || (company != null && company !== '' && !companyId)) return null
  try {
    const { client, actor } = await authenticate()
    const rows = await readCatalogPlans('stock')
    // Remembering a verified price choice is preparation only; it grants no sale.
    if (!rows || !rows.some(row => row.id === planId && approvedOffer(row)?.platform === 'stock')) return null
    if (companyId && !(await readOwned(client, actor.subject)).some(row => row.companyId === companyId)) return null
    const latest = await verifyBuyer(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session) return null
    const managed = managedSandboxEnabled()
    const retainedDev = !managed && process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co'
    const trialOffer = retainedDev ? wz05TrialOffer() : undefined
    if (retainedDev && trialOffer?.id !== planId) return null
    const result = retainedDev
      ? await client.rpc(trialOffer?.publicTier === 'pro' ? 'wz05_remember_pro_stock_purchase' : 'wz05_remember_stock_purchase',
          { p_plan: planId, p_company: companyId })
        .abortSignal(AbortSignal.timeout(2500))
      : await createAdminClient().rpc(managed ? 'wz08_managed_stock_billing_remember_intent' : 'stock_billing_remember_intent', {
        p_actor: latest.subject, p_session: latest.session, p_auth_until: latest.until,
        p_plan: planId, p_company: companyId,
      })
    const parsed = intent.safeParse(result.data)
    return !result.error && parsed.success && parsed.data.planId === planId && parsed.data.companyId === companyId ? parsed.data : null
  } catch { return null }
}

export type StockPurchaseResult = { status: 'checkout'; redirectUrl: string }
  | { status: 'paid' | 'closed' | 'denied' | 'preparation_required' | 'pending' | 'unavailable' | 'renewal_not_due' | 'renewal_seats' }

/** Only server-derived Company/resource identity reaches the existing engine. */
export async function startStockPurchase(input: { plan: unknown; company: unknown }): Promise<StockPurchaseResult> {
  if (process.env.STOCK_DUITKU_SANDBOX === 'true' && !managedSandboxEnabled()) return { status: 'closed' }
  const planId = stockPlanId(input.plan)
  const companyId = stockCompanyId(input.company)
  if (!planId || !companyId) return { status: 'denied' }
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED) return { status: 'closed' }
  try {
    const { client, actor } = await authenticate()
    const workspaces = await readOwned(client, actor.subject)
    const workspace = workspaces.find(row => row.companyId === companyId)
    if (!workspace) return { status: 'denied' }
    if (!workspace.stockTenantId) return { status: 'preparation_required' }
    const targetDiffers = Boolean(workspace.subscription && workspace.subscription.planId !== planId)
    // A browser retry after successful payment must not create another charge.
    if (workspace.activation === 'pending') return { status: 'paid' }
    const isActivePaid = Boolean(
      workspace.subscription?.expiresAt &&
      Date.parse(workspace.subscription.expiresAt) > Date.now() &&
      workspace.hasPaidContract,
    )
    const isImmediateUpgrade = Boolean(
      isActivePaid &&
      workspace.activation === 'active' &&
      managedSandboxEnabled() &&
      workspace.subscription?.planId === STOCK_BASIC_PLAN_ID &&
      planId === STOCK_PRO_PLAN_ID,
    )
    if (isActivePaid && !isImmediateUpgrade) {
      return { status: targetDiffers ? 'renewal_not_due' : 'paid' }
    }
    if (workspace.activation === 'suspended' && (!workspace.subscription?.expiresAt ||
        Date.parse(workspace.subscription.expiresAt) > Date.now())) return { status: 'denied' }
    if (managedSandboxEnabled()) {
      if (workspace.accessProtocol !== 'membership' || !(await stockMembershipPurchaseReady(client, companyId))) {
        return { status: 'preparation_required' }
      }
      const { startManagedStockCheckout } = await import('@/lib/stock-checkout-v2')
      const result = await startManagedStockCheckout({ companyId, instanceId: workspace.reservationId, planId }, actor)
      if (!result.ok) {
        if (result.code === 'renewal_seats') return { status: 'renewal_seats' }
        if (result.code === 'pending') return { status: 'pending' }
        return { status: result.status === 401 ? 'denied' : 'unavailable' }
      }
      const redirectUrl = process.env.STOCK_DUITKU_SANDBOX === 'true'
        ? (/^https:\/\/app-sandbox[.]duitku[.]com\/redirect_checkout[?]reference=[A-Za-z0-9]{1,100}$/.test(result.redirectUrl)
          ? result.redirectUrl : null)
        : safeStockPaymentRedirect(result.redirectUrl, 'sandbox')
      return redirectUrl ? { status: 'checkout', redirectUrl } : { status: 'unavailable' }
    }
    if (process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co') {
      const { startWz05SandboxCheckout } = await import('@/lib/wz05-sandbox-billing')
      if (wz06RenewalRuntime()) {
        if (!workspace.hasPaidContract || workspace.subscription?.planId !== planId) return { status: 'denied' }
      } else {
        if (planId !== wz05TrialOffer()?.id) return { status: 'closed' }
        if (!(await stockMembershipPurchaseReady(client, companyId))) return { status: 'preparation_required' }
      }
      const latest = await verifyNativeCoreSession(client)
      if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session) return { status: 'denied' }
      return startWz05SandboxCheckout({ subject: latest.subject, session: latest.session, until: latest.until, companyId, planId })
    }
    const rows = await readCatalogPlans('stock')
    const plan = rows?.find(row => row.id === planId)
    const offer = plan && approvedOffer(plan)
    const issued = workspace.invoices.some(row => row.planId === planId && ['unpaid', 'awaiting_payment'].includes(row.status))
    const ownedContract = workspace.hasPaidContract || issued ? workspace.subscription?.planId ?? null : null
    if (!plan || !offer || offer.platform !== 'stock') return { status: 'closed' }
    const sandbox = await sandboxPurchaseAllowed(plan, workspace.coreTenantId)
    const purchaseRows = sandbox ? rows!.map(row => approvedOffer(row)?.platform === 'stock' ? { ...row, is_active: true, is_for_sale: true } : row) : rows!
    if (purchaseError(sandbox ? { ...plan, is_active: true, is_for_sale: true } : plan, purchaseRows, ownedContract, 'monthly', sandbox ? true : undefined)) return { status: 'closed' }
    if (targetDiffers && (!workspace.hasPaidContract || workspace.accessProtocol !== 'membership' ||
        !workspace.subscription?.expiresAt)) return { status: 'denied' }
    if (workspace.invoices.some(row => ['unpaid', 'awaiting_payment'].includes(row.status) && row.planId !== planId)) return { status: 'pending' }
    if (!workspace.hasPaidContract &&
        (workspace.accessProtocol === 'membership' || STOCK_MEMBERSHIP_PREPARATION_ENABLED) &&
        (!STOCK_MEMBERSHIP_PREPARATION_ENABLED || !(await stockMembershipPurchaseReady(client, companyId)))) return { status: 'preparation_required' }

    let latest = await verifyNativeCoreSession(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session) return { status: 'denied' }
    const admin = createAdminClient()
    const prepared = await admin.rpc('stock_billing_prepare_account', {
      p_actor: latest.subject, p_session: latest.session, p_auth_until: latest.until,
      p_company: workspace.companyId, p_reservation: workspace.reservationId, p_plan: planId,
    })
    if (prepared.error || prepared.data?.tenantId !== workspace.coreTenantId || prepared.data?.planId !== planId) return { status: 'unavailable' }
    latest = await verifyNativeCoreSession(client)
    const fresh = (await readOwned(client, actor.subject)).find(row => row.companyId === companyId)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session ||
        !fresh || fresh.reservationId !== workspace.reservationId || fresh.coreTenantId !== workspace.coreTenantId ||
        fresh.stockTenantId !== workspace.stockTenantId) return { status: 'denied' }
    if (fresh.activation === 'pending' || (fresh.activation === 'active' && fresh.subscription?.expiresAt &&
        Date.parse(fresh.subscription.expiresAt) > Date.now())) return { status: 'paid' }
    if (targetDiffers && (!fresh.hasPaidContract || fresh.accessProtocol !== 'membership' ||
        fresh.subscription?.planId !== workspace.subscription?.planId ||
        fresh.subscription?.expiresAt !== workspace.subscription?.expiresAt)) return { status: 'pending' }

    const authority = await issueStockBillingAuthority({ companyId, tenantId: workspace.coreTenantId, planId })
    if (!authority) return { status: 'denied' }
    const result = await selfServiceChange({ tenantId: workspace.coreTenantId, planId, period: 'monthly', durableCheckout: true, stockAuthority: authority })
    if (!result.ok && result.error === 'STOCK_TIER_RENEWAL_SEATS') return { status: 'renewal_seats' }
    if (!result.ok || result.kind !== 'checkout') return { status: 'pending' }
    const stored = await admin.from('subscription_invoices')
      .select('id,tenant_id,plan_id,period,amount,status,midtrans_mode,redirect_url')
      .eq('id', result.invoiceId).eq('tenant_id', workspace.coreTenantId).maybeSingle()
    if (stored.error || stored.data?.plan_id !== planId || stored.data.period !== 'monthly' ||
        Number(stored.data.amount) !== offer.price || stored.data.redirect_url !== result.redirectUrl ||
        !['unpaid', 'awaiting_payment'].includes(stored.data.status)) return { status: 'unavailable' }
    const redirectUrl = safeStockPaymentRedirect(stored.data.redirect_url, stored.data.midtrans_mode)
    return redirectUrl ? { status: 'checkout', redirectUrl } : { status: 'unavailable' }
  } catch {
    // Checkout may already exist after an uncertain response. Never repeat a
    // financial operation here; invoice/order recovery belongs to the engine.
    return { status: 'unavailable' }
  }
}

export type StockDowngradeResult =
  | { status: 'scheduled'; effectiveAt: string | null }
  | { status: 'cancelled' }
  | { status: 'seats_exceeded' }
  | { status: 'open_invoice' }
  | { status: 'not_eligible' }
  | { status: 'denied' }
  | { status: 'unavailable' }

/** Schedule a Global SaaS end-of-period downgrade (Pro -> Basic) with zero charge today. */
export async function scheduleStockDowngrade(input: { company: unknown; plan: unknown }): Promise<StockDowngradeResult> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED || !managedSandboxEnabled()) return { status: 'unavailable' }
  const companyId = stockCompanyId(input.company)
  const planId = stockPlanId(input.plan)
  if (!companyId || planId !== STOCK_BASIC_PLAN_ID) return { status: 'denied' }
  try {
    const { client, actor } = await authenticate()
    const workspaces = await readOwned(client, actor.subject)
    if (workspaces.length !== 1) return { status: 'denied' }
    const workspace = workspaces[0]
    if (workspace.companyId !== companyId) return { status: 'denied' }
    if (workspace.activation !== 'active' || workspace.subscription?.planId !== STOCK_PRO_PLAN_ID) {
      return { status: 'not_eligible' }
    }
    const latest = await verifyBuyer(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session) {
      return { status: 'denied' }
    }
    const result = await createAdminClient().rpc('core_v2_stock_schedule_downgrade', {
      p_actor: latest.subject,
      p_session: latest.session,
      p_auth_until: latest.until,
      p_company: companyId,
      p_target_plan: planId,
    })
    if (result.error) {
      const msg = result.error.message ?? ''
      if (msg.includes('STOCK_DOWNGRADE_SEATS_EXCEEDED')) return { status: 'seats_exceeded' }
      if (msg.includes('STOCK_OPEN_INVOICE_CONFLICT')) return { status: 'open_invoice' }
      if (msg.includes('STOCK_DOWNGRADE_NOT_ELIGIBLE')) return { status: 'not_eligible' }
      if (msg.includes('STOCK_DOWNGRADE_DENIED') || msg.includes('STOCK_BILLING_DENIED')) return { status: 'denied' }
      return { status: 'unavailable' }
    }
    const effectiveAt = typeof result.data?.effectiveAt === 'string' ? result.data.effectiveAt : workspace.subscription?.expiresAt ?? null
    return { status: 'scheduled', effectiveAt }
  } catch {
    return { status: 'unavailable' }
  }
}

/** Cancel a previously scheduled end-of-period downgrade (idempotent). */
export async function cancelStockDowngrade(input: { company: unknown }): Promise<StockDowngradeResult> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED || !managedSandboxEnabled()) return { status: 'unavailable' }
  const companyId = stockCompanyId(input.company)
  if (!companyId) return { status: 'denied' }
  try {
    const { client, actor } = await authenticate()
    const workspaces = await readOwned(client, actor.subject)
    if (workspaces.length !== 1) return { status: 'denied' }
    const workspace = workspaces[0]
    if (workspace.companyId !== companyId) return { status: 'denied' }
    const latest = await verifyBuyer(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session) {
      return { status: 'denied' }
    }
    const result = await createAdminClient().rpc('core_v2_stock_cancel_downgrade', {
      p_actor: latest.subject,
      p_session: latest.session,
      p_auth_until: latest.until,
      p_company: companyId,
    })
    if (result.error) {
      const msg = result.error.message ?? ''
      if (msg.includes('STOCK_DOWNGRADE_NOT_ELIGIBLE')) return { status: 'not_eligible' }
      if (msg.includes('STOCK_DOWNGRADE_DENIED') || msg.includes('STOCK_BILLING_DENIED')) return { status: 'denied' }
      return { status: 'unavailable' }
    }
    return { status: 'cancelled' }
  } catch {
    return { status: 'unavailable' }
  }
}
