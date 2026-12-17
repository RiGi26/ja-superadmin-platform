import { ACTIVE_STOCK_ORIGIN, ACTIVE_CORE_ORIGIN } from '@/lib/stock-active-protocol'
import { readStockOperatorWorkspaces } from '@/lib/stock-operator-workspaces'
import { readStockBillingAccount } from '@/lib/stock-self-payment'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const url = new URL(request.url)
  if (url.origin !== ACTIVE_CORE_ORIGIN || url.pathname !== '/api/stock/employee' || url.search ||
      request.headers.get('origin') !== ACTIVE_STOCK_ORIGIN) return new Response(null, { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': ACTIVE_STOCK_ORIGIN,
    'Access-Control-Allow-Credentials': 'true',
    'Cache-Control': 'private, no-store',
    Vary: 'Origin',
  }
  const [list, owned] = await Promise.all([readStockOperatorWorkspaces(), readStockBillingAccount()])
  if (list.status !== 'ready' || owned.status !== 'ready') return new Response(null, { status: 401, headers })
  const teams = list.workspaces.filter(row => !owned.workspaces.some(owner => owner.companyId === row.companyId))
  if (teams.length !== 1) return new Response(null, { status: teams.length ? 409 : 403, headers })
  const { companyId, instanceId, companyName } = teams[0]
  return Response.json({ companyId, instanceId, companyName }, { headers })
}
