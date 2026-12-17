import 'server-only'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { STOCK_MEMBERSHIP_RUNTIME_ENABLED } from '@/lib/stock-membership-protocol'

const workspace = z.object({
  companyId: z.uuid(), companyName: z.string().min(2).max(100), instanceId: z.uuid(),
  membershipId: z.uuid(), coreSubject: z.uuid(), role: z.enum(['admin','staff','produksi']),
}).strict()
const employeeMemberships = z.array(z.object({
  id: z.uuid(), company_id: z.uuid(), core_auth_user_id: z.uuid(),
  role: z.literal('member'), status: z.literal('active'),
}).strict()).max(20)
export type StockOperatorWorkspace = z.infer<typeof workspace>
export type StockOperatorWorkspaceList = { status: 'ready'; workspaces: StockOperatorWorkspace[] }
  | { status: 'closed' | 'unavailable'; workspaces: [] }

/** Discovery only. Stock still verifies both native identities and commits the
 * explicit selection before granting operational access. No billing is read.
 */
export async function readStockOperatorWorkspaces(): Promise<StockOperatorWorkspaceList> {
  if (!STOCK_MEMBERSHIP_RUNTIME_ENABLED) return { status: 'closed', workspaces: [] }
  try {
    const client = await createClient()
    const actor = await verifyNativeCoreSession(client)
    if (!actor.customer || Date.parse(actor.until)<=Date.now()) throw new Error('STOCK_OPERATOR_WORKSPACES_DENIED')
    const signal = AbortSignal.timeout(2500)
    const [result, registry] = await Promise.all([
      client.rpc('core_stock_operator_workspaces').abortSignal(signal),
      client.from('company_memberships').select('id,company_id,core_auth_user_id,role,status')
        .eq('core_auth_user_id', actor.subject).eq('role', 'member').eq('status', 'active')
        .limit(21).abortSignal(signal),
    ])
    if (result.error || registry.error) throw new Error('STOCK_OPERATOR_WORKSPACES_UNAVAILABLE')
    const rows = z.array(workspace).max(20).parse(result.data)
    const members = employeeMemberships.parse(registry.data)
    if (rows.some(row=>row.coreSubject!==actor.subject) || new Set(rows.map(row=>row.companyId)).size!==rows.length ||
        members.some(row => row.core_auth_user_id !== actor.subject) || new Set(members.map(row => row.company_id)).size !== members.length) {
      throw new Error('STOCK_OPERATOR_WORKSPACES_DENIED')
    }
    const current = await verifyNativeCoreSession(client)
    if (!current.customer || current.subject!==actor.subject || current.session!==actor.session ||
        Math.min(Date.parse(actor.until),Date.parse(current.until))<=Date.now()) throw new Error('STOCK_OPERATOR_WORKSPACES_DENIED')
    const workspaces = rows.filter(row => members.some(member =>
      member.id === row.membershipId && member.company_id === row.companyId))
    return { status: 'ready', workspaces }
  } catch { return { status: 'unavailable', workspaces: [] } }
}
