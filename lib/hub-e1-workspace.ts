import 'server-only'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { createStockWorkspace } from '@/lib/stock-workspace-create'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'
import { e1WorkspaceRequestSchema } from '@/lib/e1-workspace'

// Reuse the approved canonical RFC UUID codec, including normalization. Generic
// z.uuid() also accepts special nil/max UUIDs that native SSO cannot continue.
const uuid = e1WorkspaceRequestSchema.shape.idempotencyKey
export const hubE1Keys = z.object({ admissionId: uuid, commandId: uuid }).strict()
  .refine(value => value.admissionId.toLowerCase() !== value.commandId.toLowerCase())
export const hubE1Selectors = z.object({ commandId: uuid, companyId: uuid, reservationId: uuid }).strict()
export type HubE1Status = 'new' | 'invalid' | 'reserved' | 'quarantined' | 'pending' | 'active' | 'suspended' | 'unconfirmed' | 'denied' | 'blocked'
export type HubE1State = { status: HubE1Status; companyName?: string; selected?: z.infer<typeof hubE1Selectors> }

const managedWorkspace = z.object({
  companyId: uuid,
  companyName: z.string().min(2).max(100),
  reservationId: uuid,
  ownerId: uuid,
  activation: z.enum(['not_started', 'pending', 'active', 'suspended']),
}).passthrough()

export function hubE1ReturnPath(selected: z.infer<typeof hubE1Selectors>) {
  return `/hub/workspace?${new URLSearchParams(selected)}`
}

export async function submitHubE1Workspace(keys: unknown, form: unknown): Promise<HubE1State> {
  if (!(form instanceof FormData)) return { status: 'invalid' }
  const parsedKeys = hubE1Keys.safeParse(keys)
  // Next.js adds its own $ACTION_ fields. Application fields remain a closed set.
  const fields = [...form.keys()].filter(key => !key.startsWith('$ACTION_'))
  if (!parsedKeys.success || fields.length !== 1 || fields[0] !== 'companyName') return { status: 'invalid' }
  const input = e1WorkspaceRequestSchema.safeParse({ companyName: form.get('companyName'), idempotencyKey: parsedKeys.data.admissionId })
  if (!input.success) return { status: 'invalid' }
  try {
    const result = await createStockWorkspace({ commandId: parsedKeys.data.commandId, companyName: input.data.companyName })
    if (result.status === 'reserved') {
      const selected = hubE1Selectors.parse({ commandId: parsedKeys.data.commandId,
        companyId: result.workspace.companyId, reservationId: result.workspace.instanceId })
      return { status: 'reserved', companyName: input.data.companyName, selected }
    }
    return { status: result.status === 'unconfirmed' ? 'unconfirmed' : result.status === 'closed' ? 'blocked' : 'denied',
      companyName: input.data.companyName }
  } catch {
    // A response may have been lost after admission. Preserve both command keys.
    return { status: 'unconfirmed', companyName: input.data.companyName }
  }
}

export async function readHubE1Workspace(input: unknown): Promise<HubE1State> {
  const selected = hubE1Selectors.safeParse(input)
  if (!selected.success) return { status: 'invalid' }
  try {
    const client = await createClient()
    const sandbox = managedSandboxEnabled()
    const verify = sandbox ? (await import('@/lib/stock-managed-customer')).verifyManagedStockCustomer : verifyNativeCoreSession
    const actor = await verify(client)
    if (!actor.customer || Date.parse(actor.until) <= Date.now()) return { status: 'denied' }
    const findWorkspace = (data: unknown) => {
      const rows = z.array(managedWorkspace).max(20).safeParse(data)
      return rows.success ? rows.data.find(row => row.companyId === selected.data.companyId &&
        row.reservationId === selected.data.reservationId && row.ownerId === actor.subject) : undefined
    }
    const owned = await client.rpc(sandbox ? 'core_v2_stock_owned_workspaces' : 'stock_billing_owned_workspaces')
    let workspace = owned.error ? undefined : findWorkspace(owned.data)
    if (!workspace && !sandbox) {
      const managed = await client.rpc('wz08_managed_stock_billing_owned_workspaces')
      if (managed.error && owned.error) return { status: 'unconfirmed', selected: selected.data }
      workspace = managed.error ? undefined : findWorkspace(managed.data)
    }
    const latest = await verify(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session ||
      Date.parse(latest.until) <= Date.now()) return { status: 'denied' }
    if (!workspace) return { status: 'denied' }
    return { status: workspace.activation === 'not_started' ? 'reserved' : workspace.activation,
      selected: selected.data, companyName: workspace.companyName }
  } catch { return { status: 'denied' } }
}
