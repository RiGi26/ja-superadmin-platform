import { z } from 'zod'
import { ACTIVE_STOCK_ORIGIN, ACTIVE_CORE_ORIGIN } from '@/lib/stock-active-protocol'
import { readStockBillingAccount } from '@/lib/stock-self-payment'
import { readStockMemberBody, verifyStockMember } from '@/lib/stock-member-signature'
import { readStockOperatorOwnerView, inviteStockOperator, cancelStockOperatorInvitation } from '@/lib/stock-operator-owner'
import { readStockMemberOwnerView, changeStockMember, retryStockMember } from '@/lib/stock-member-owner'

const uuid = z.uuid()
const role = z.enum(['staff', 'produksi', 'admin'])
const member = { membershipId: uuid, commandId: uuid, expectedRevision: z.number().int().positive() }
const operation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('invite'), commandId: uuid, role, email: z.string().trim().max(254).pipe(z.email()) }),
  z.strictObject({ action: z.literal('cancel'), commandId: uuid, inviteId: uuid }),
  z.strictObject({ action: z.literal('role'), ...member, role }),
  z.strictObject({ action: z.literal('revoke'), ...member, confirm: z.literal(true) }),
  z.strictObject({ action: z.literal('retry'), eventId: uuid }),
])
function parseCommand(raw: string, secret: string) {
  const message = JSON.parse(raw)
  if (message?.reduction === true) {
    const reduced = z.strictObject({ reduction: z.literal(true), companyId: uuid, command: operation }).parse(message)
    if (!['read', 'cancel', 'revoke', 'retry'].includes(reduced.command.action)) return null
    return reduced
  }
  const proof = z.strictObject({ body: z.string(), timestamp: z.string(), nonce: z.string(), signature: z.string() }).parse(message)
  if (!verifyStockMember(secret, 'team', proof.timestamp, proof.nonce, proof.signature, proof.body)) return null
  const { tenant, subject, command } = z.strictObject({ tenant: uuid, subject: uuid, command: z.string() }).parse(JSON.parse(proof.body))
  return { reduction: false as const, tenant, subject, command: operation.parse(JSON.parse(command)) }
}

const headers = {
  'Access-Control-Allow-Origin': ACTIVE_STOCK_ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Methods': 'POST',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'private, no-store',
  Vary: 'Origin',
}
function allowed(request: Request) {
  const url = new URL(request.url)
  return url.origin === ACTIVE_CORE_ORIGIN && url.pathname === '/api/stock/team' && !url.search &&
    request.headers.get('origin') === ACTIVE_STOCK_ORIGIN
}
export function OPTIONS(request: Request) {
  if (!allowed(request) || request.headers.get('access-control-request-method') !== 'POST') return new Response(null, { status: 403 })
  return new Response(null, { status: 204, headers })
}
const reply = (status: string, data?: unknown) => Response.json({ status, data }, { headers })
export async function POST(request: Request) {
  if (!allowed(request)) return new Response(null, { status: 403 })
  const secret = process.env.BILLING_SYNC_SECRET
  if (!secret || secret.length < 32) return reply('closed')
  let validated = false
  try {
    const raw = await readStockMemberBody(request)
    if (!raw) return reply('denied')
    const scope = parseCommand(raw, secret)
    if (!scope) return reply('denied')
    const input = scope.command
    validated = true
    const account = await readStockBillingAccount()
    if (account.status !== 'ready') return reply('session')
    if (account.workspaces.length !== 1) return reply('denied')
    const matches = account.workspaces.filter(row => row.accessProtocol === 'membership' && row.hasPaidContract &&
      (scope.reduction ? row.companyId === scope.companyId && row.activation === 'suspended'
        : row.stockTenantId === scope.tenant && row.ownerId === scope.subject && row.activation === 'active'))
    if (matches.length !== 1) return reply('denied')
    const { companyId, reservationId: instanceId } = matches[0]
    if (input.action === 'read') {
      const [invites, roster] = await Promise.all([readStockOperatorOwnerView(companyId), readStockMemberOwnerView(companyId)])
      if (invites && invites.instanceId !== instanceId) return reply('denied')
      if (!invites && !roster) return reply('closed')
      return reply('ready', {
        companyName: matches[0].companyName, availableSeats: invites?.availableSeats,
        canInvite: !scope.reduction && !!invites?.canInvite && !!roster?.canManage,
        invitations: invites?.invitations, members: roster?.members, canManage: roster?.canManage ?? false,
      })
    }
    switch (input.action) {
      case 'invite':
        if (!(await readStockMemberOwnerView(companyId))?.canManage) return reply('closed')
        return reply(await inviteStockOperator({ companyId, instanceId, commandId: input.commandId, email: input.email, role: input.role }))
      case 'cancel':
        return reply(await cancelStockOperatorInvitation({ companyId, commandId: input.commandId, inviteId: input.inviteId }))
      case 'retry':
        return reply(await retryStockMember({ companyId, eventId: input.eventId }))
      case 'role':
      case 'revoke':
        return reply(await changeStockMember({ companyId, commandId: input.commandId, membershipId: input.membershipId,
          expectedRevision: input.expectedRevision, action: input.action, role: input.action === 'role' ? input.role : null }))
    }
  } catch {
    return reply(validated ? 'unconfirmed' : 'denied')
  }
}
