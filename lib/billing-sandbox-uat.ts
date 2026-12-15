import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { approvedOffer, type CatalogPlan } from '@/lib/plan-catalog'
import { STOCK_PAID_BILLING_RUNTIME_ENABLED } from '@/lib/stock-purchase-policy'

const legacyBillingCore = 'https://hxhusfkrlafxdnyasmsu.supabase.co'
const canonicalHub = 'https://hub.webzoka.com'
const retainedDevCore = 'https://mcvekinhgcqygfddyifs.supabase.co'
const retainedDevHub = 'http://localhost:3000'
const retainedDevCodespace = 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp'
const retainedDevCallback = `https://${retainedDevCodespace}-41805.app.github.dev/api/midtrans/wz05`
const devAuthorizationEnd = Date.parse('2026-12-25T09:27:00Z')

export function isRetainedDevBillingRealm(issuer = process.env.NEXT_PUBLIC_SUPABASE_URL): boolean {
  return issuer === retainedDevCore
}

export function isRetainedDevSandboxOrder(orderId: string, mode: unknown): boolean {
  return mode === 'sandbox' && /^WZ05-SUB-\d{4}-[A-F0-9]{8}-MON$/.test(orderId)
}

function sandboxNotificationTarget(): string | null {
  if (process.env.BILLING_SANDBOX_UAT_ENABLED !== 'true') return null
  if ((process.env.NEXT_PUBLIC_SUPABASE_URL === legacyBillingCore || isRetainedDevBillingRealm()) &&
      process.env.WEBZOKA_HUB_APP_URL === canonicalHub) {
    return canonicalHub + '/api/billing/webhook'
  }
  const until = Date.parse(process.env.WZ05_SANDBOX_UNTIL ?? '')
  if (!isRetainedDevBillingRealm() || process.env.WEBZOKA_HUB_APP_URL !== retainedDevHub ||
      process.env.CODESPACE_NAME !== retainedDevCodespace ||
      process.env.WZ05_SANDBOX_CALLBACK_URL !== retainedDevCallback ||
      !(until > Date.now() && until <= devAuthorizationEnd) ||
      !process.env.MIDTRANS_SERVER_KEY_SANDBOX?.trim() ||
      process.env.MIDTRANS_SERVER_KEY || process.env.MIDTRANS_SERVER_KEY_PRODUCTION) return null
  return retainedDevCallback
}

/** A finite database-owned test cohort can exercise the normal purchase engine
 * with inactive approved offers. It cannot enable ordinary sales or Production
 * payments; all keys, amounts and ownership still pass the normal server checks.
 */
export async function sandboxPurchaseAllowed(plan: CatalogPlan, tenantId: string): Promise<boolean> {
  const offer = approvedOffer(plan)
  const devSandbox = isRetainedDevBillingRealm()
  if (!sandboxNotificationTarget() || plan.platform !== 'stock' || !offer ||
      (devSandbox && offer.publicTier !== 'basic')) return false
  try {
    if (!devSandbox) {
      const result = await createAdminClient().rpc('billing_sandbox_uat_allowed', {
        p_tenant: tenantId, p_plan: plan.id,
      }).abortSignal(AbortSignal.timeout(1500))
      if (!result.error && result.data === true) return true
    }
    if (!STOCK_PAID_BILLING_RUNTIME_ENABLED) return false
    const company = await createAdminClient().rpc('stock_billing_sandbox_allowed', { p_tenant: tenantId, p_plan: plan.id })
      .abortSignal(AbortSignal.timeout(1500))
    return !company.error && company.data === true
  } catch { return false }
}

export async function prepareSandboxCheckoutPlan<T extends CatalogPlan>(plan: T, tenantId: string) {
  const sandboxUat = await sandboxPurchaseAllowed(plan, tenantId)
  return { plan: sandboxUat ? { ...plan, is_active: true, is_for_sale: true } : plan, sandboxUat }
}

export function sandboxNotificationHeaders(sandboxUat: boolean): Record<string, string> {
  if (!sandboxUat) return {}
  const callback = sandboxNotificationTarget()
  if (!callback) throw new Error('SANDBOX_NOTIFICATION_TARGET_UNAVAILABLE')
  return { 'X-Override-Notification': callback }
}

// The original legacy sandbox cohort retains its exact return/replay behavior.
// Company eligibility does not inherit a legacy fixture's redirect or diagnostic.
async function legacySandboxCohortAllowed(tenantId: string): Promise<boolean> {
  if (process.env.BILLING_SANDBOX_UAT_ENABLED !== 'true' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== legacyBillingCore ||
      process.env.WEBZOKA_HUB_APP_URL !== canonicalHub) return false
  try {
    const result = await createAdminClient().rpc('billing_sandbox_uat_allowed', {
      p_tenant: tenantId, p_plan: '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2001',
    }).abortSignal(AbortSignal.timeout(1500))
    return !result.error && result.data === true
  } catch { return false }
}

export async function sandboxBillingReturnUrl(tenantId: string, normalUrl: string | null): Promise<string | null> {
  return await legacySandboxCohortAllowed(tenantId) ? 'https://webzoka-stock-platform.vercel.app/dashboard' : normalUrl
}

export async function sandboxSyncReplayProbeAllowed(tenantId: string): Promise<boolean> {
  return process.env.BILLING_SANDBOX_REPLAY_PROBE_ENABLED === 'true' && await legacySandboxCohortAllowed(tenantId)
}
