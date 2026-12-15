import 'server-only'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { CORE_E1_ORIGIN } from '@/lib/e1-realm'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'
import { STOCK_PAID_BILLING_RUNTIME_ENABLED } from '@/lib/stock-purchase-policy'
import { STOCK_MEMBERSHIP_PREPARATION_ENABLED } from '@/lib/stock-membership-protocol'

// Independent source fuse. Enabling this requires the complete reciprocal
// provisioning/selection successor, reviewed migrations and rollout authority.
export const STOCK_WORKSPACE_CREATION_ENABLED = true
export const STOCK_CHECKOUT_WORKSPACE_CREATION_ENABLED = STOCK_WORKSPACE_CREATION_ENABLED &&
  STOCK_MEMBERSHIP_PREPARATION_ENABLED && STOCK_PAID_BILLING_RUNTIME_ENABLED
const uuid=z.uuid().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
const request=z.object({commandId:uuid,companyName:z.string().trim().min(2).max(100).regex(/^[^\p{Cc}]+$/u)}).strict()
const receipt=z.object({companyId:uuid,eventId:uuid,eventHash:z.string().regex(/^[0-9a-f]{64}$/),revision:z.literal(0)}).strict()
const reserved=z.object({version:z.literal(2),status:z.literal('reserved'),commandId:uuid,companyId:uuid,
  instanceId:uuid,companyName:z.string(),receipt,accessGranted:z.literal(false)}).strict()
export type StockWorkspaceCreation={status:'reserved';workspace:z.infer<typeof reserved>}|{status:'closed'|'denied'|'unconfirmed'}
const googleSignupCore = 'https://mcvekinhgcqygfddyifs.supabase.co'
const freshWorkspaceDenials = new Set([
  'WZ05_WORKSPACE_DENIED',
  'WZ05_WORKSPACE_EXISTING_AUTHORITY',
  'WZ05_WORKSPACE_REPLAY_CONFLICT',
  'WZ05_WORKSPACE_ADMISSION_EXPIRED',
])

/** The caller chooses only a new business name and idempotency command.
 * Existing-business attachment, identity, Owner role and resource IDs are never
 * accepted from the browser. A reservation cannot authorize Stock or billing. */
export async function createStockWorkspace(input:unknown):Promise<StockWorkspaceCreation> {
  const retainedDev = process.env.NEXT_PUBLIC_SUPABASE_URL === googleSignupCore &&
    process.env.CODESPACE_NAME === 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp' && process.env.WEBZOKA_HUB_APP_URL === 'http://localhost:3000'
  const hostedGoogle = !retainedDev && process.env.NEXT_PUBLIC_SUPABASE_URL === googleSignupCore &&
    process.env.HUB_GOOGLE_PUBLIC_ENABLED === 'true'
  if (!STOCK_WORKSPACE_CREATION_ENABLED || (retainedDev
    ? process.env.CODESPACE_NAME !== 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp' || process.env.WEBZOKA_HUB_APP_URL !== 'http://localhost:3000'
    : process.env.NEXT_PUBLIC_SUPABASE_URL !== CORE_E1_ORIGIN)) return {status:'closed'}
  const parsed=request.safeParse(input)
  if(!parsed.success) return {status:'denied'}
  let attempted=false
  try {
    const client=await createClient()
    const managed = managedSandboxEnabled()
    const verify = managed ? (await import('@/lib/stock-managed-customer')).verifyManagedStockCustomer : verifyNativeCoreSession
    const actor=await verify(client)
    if(!actor.customer || Date.parse(actor.until)<=Date.now()) return {status:'denied'}
    let freshWorkspace = retainedDev
    if (hostedGoogle && !managed) {
      const google = await client.rpc('hub_google_session_is_live').abortSignal(AbortSignal.timeout(2500))
      if (google.error || typeof google.data !== 'boolean') return {status:'unconfirmed'}
      if (google.data) {
        const catalog = await client.rpc('wz05_read_stock_catalog').abortSignal(AbortSignal.timeout(2500))
        if (catalog.error || (catalog.data !== null && !Array.isArray(catalog.data))) return {status:'unconfirmed'}
        freshWorkspace = Array.isArray(catalog.data) && catalog.data.length > 0
      }
      const latest = await verifyNativeCoreSession(client)
      if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session ||
        Date.parse(latest.until) <= Date.now()) return {status:'denied'}
    }
    attempted=true
    const workspace = { p_command:parsed.data.commandId,p_company_name:parsed.data.companyName }
    const command = freshWorkspace
      ? client.rpc('wz05_create_stock_workspace', workspace)
      : createAdminClient().rpc(managed ? 'core_v2_stock_workspace_create' : 'core_stock_workspace_create', {
        p_actor:actor.subject,p_session:actor.session,p_auth_until:actor.until,...workspace,
      })
    const result = await command.abortSignal(AbortSignal.timeout(2500))
    if (freshWorkspace && result.error?.code === 'P0001' && freshWorkspaceDenials.has(result.error.message)) {
      return {status:'denied'}
    }
    const value=reserved.safeParse(result.data)
    if(result.error || !value.success || value.data.commandId!==parsed.data.commandId ||
      value.data.companyName!==parsed.data.companyName || value.data.receipt.companyId!==value.data.companyId) return {status:'unconfirmed'}
    const latest=await verify(client)
    if(!latest.customer || latest.subject!==actor.subject || latest.session!==actor.session ||
      Date.parse(actor.until)<=Date.now() || Date.parse(latest.until)<=Date.now()) return {status:'unconfirmed'}
    return {status:'reserved',workspace:value.data}
  } catch { return {status:attempted?'unconfirmed':'denied'} }
}
