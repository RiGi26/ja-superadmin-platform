import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { loadStockModule, stockPolicyFixture } from './stock-self-payment-unit-harness.mjs'

const active = loadStockModule('stock-active-protocol.ts')
const signature = loadStockModule('stock-member-signature.ts')
const secret = randomBytes(32).toString('hex')
const workspace = { companyId: randomUUID(), ownerId: randomUUID(), stockTenantId: randomUUID(),
  reservationId: randomUUID(), hasPaidContract: true, activation: 'active', accessProtocol: 'membership' }
const commandId = randomUUID(), membershipId = randomUUID()
const origin = active.ACTIVE_STOCK_ORIGIN
const teamUrl = active.ACTIVE_CORE_ORIGIN + '/api/stock/team'
const employeeUrl = active.ACTIVE_CORE_ORIGIN + '/api/stock/employee'

function setup({ rows = [workspace], members = [], live = true, canManage = true } = {}) {
  const calls = []
  const record = name => async input => { calls.push({ name, input }); return 'saved' }
  const mocks = {
    '@/lib/stock-active-protocol': active,
    '@/lib/stock-member-signature': signature,
    '@/lib/stock-self-payment': { readStockBillingAccount: async () => ({ status: live ? 'ready' : 'unavailable', workspaces: rows }) },
    '@/lib/stock-operator-workspaces': { readStockOperatorWorkspaces: async () => ({ status: live ? 'ready' : 'unavailable', workspaces: members }) },
    '@/lib/stock-operator-owner': {
      readStockOperatorOwnerView: async () => ({ instanceId: workspace.reservationId, canInvite: true, availableSeats: 1, invitations: [] }),
      inviteStockOperator: record('invite'), cancelStockOperatorInvitation: record('cancel'),
    },
    '@/lib/stock-member-owner': {
      readStockMemberOwnerView: async () => ({ canManage, members: [] }),
      changeStockMember: record('change'), retryStockMember: record('retry'),
    },
  }
  const team = loadStockModule('../app/api/stock/team/route.ts', mocks, { process: { env: { BILLING_SYNC_SECRET: secret } } })
  const employee = loadStockModule('../app/api/stock/employee/route.ts', {
    '@/lib/stock-active-protocol': active,
    '@/lib/stock-operator-workspaces': mocks['@/lib/stock-operator-workspaces'],
  })
  const post = async (value, options = {}) => {
    const body = JSON.stringify({ tenant: workspace.stockTenantId, subject: workspace.ownerId, command: JSON.stringify(value) })
    const nonce = randomBytes(16).toString('hex'), timestamp = String(Date.now() - (options.age ?? 0))
    const sign = signature.signStockMember(secret, options.direction ?? 'team', timestamp, nonce, body)
    const response = await team.POST(new Request(teamUrl, { method: 'POST', headers: {
      origin: options.origin ?? origin, 'Content-Type': 'application/json',
    }, body: JSON.stringify({ body: options.body ?? body, nonce, timestamp, signature: sign }) }))
    if (response.status === 403) return 'forbidden'
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    return (await response.json()).status
  }
  return { team, calls, post, employee: (source = origin) => employee.GET(new Request(employeeUrl, { headers: { origin: source } })) }
}

test('Stock-only preflight and short signed commands require the matching active native owner', async () => {
  const h = setup()
  const preflight = source => h.team.OPTIONS(new Request(teamUrl, { method:'OPTIONS', headers:{ origin: source, 'access-control-request-method':'POST' } }))
  assert.equal(preflight(origin).headers.get('access-control-allow-origin'), origin)
  assert.equal(preflight('https://invalid.test').status, 403)
  const cmd = { action:'invite', commandId, email:'team@example.test', role:'staff' }
  assert.equal(await h.post(cmd, {origin:'https://invalid.test'}), 'forbidden')
  for (const changes of [{age:40000},{body:'{}'},{direction:'request'}]) assert.equal(await h.post(cmd, changes), 'denied')
  for (const delta of [{ ownerId: randomUUID() }, { stockTenantId: randomUUID() }, { activation:'suspended' },
    { accessProtocol:'legacy' },{hasPaidContract:false}]) {
    const wrong = setup({rows:[{...workspace,...delta}]})
    assert.equal(await wrong.post(cmd), 'denied')
    assert.equal(wrong.calls.length, 0)
  }
  assert.equal(await setup({live:false}).post(cmd), 'session')
  assert.equal(await setup({rows:[workspace,{...workspace,stockTenantId:randomUUID()}]}).post(cmd), 'denied')
  const locked = setup({canManage:false})
  assert.equal(await locked.post(cmd), 'closed')
  assert.equal(locked.calls.length, 0)
  assert.equal(await h.post({...cmd, companyId:workspace.companyId}), 'denied')
  assert.equal(await h.post({...cmd, role:'owner'}), 'denied')
  assert.equal(h.calls.length, 0)
})

test('team operations bind the server company, preserve replay IDs and require explicit revocation', async () => {
  const h = setup()
  const target = { membershipId, expectedRevision:2, commandId }
  for (const confirm of [undefined,false,'yes']) assert.equal(await h.post({...target, action:'revoke',confirm}), 'denied')
  assert.equal(await h.post({action:'read'}),'ready')
  for (const cmd of [{action:'invite', role:'staff', commandId, email:'team@example.test'},
    {action:'cancel',commandId,inviteId:randomUUID()}, {...target,action:'role',role:'produksi'},
    {...target,action:'revoke',confirm:true}, {action:'retry',eventId:randomUUID()}]) {
    assert.equal(await h.post(cmd), 'saved')
  }
  assert.deepEqual(h.calls.map(call=>call.name),['invite','cancel','change','change','retry'])
  assert.ok(h.calls.every(call=>call.input.companyId===workspace.companyId))
  assert.equal(h.calls[0].input.instanceId,workspace.reservationId)
  assert.equal(h.calls[0].input.commandId,commandId)
  assert.equal(h.calls[3].input.role,null)
  assert.equal(h.calls[3].input.expectedRevision,2)
})

test('employee entry returns a single non-owner selector without billing or identity data', async () => {
  const row = {companyId:randomUUID(), companyName:'Toko uji', instanceId:randomUUID()}
  const h = setup({members:[{...row, coreSubject:randomUUID(),role:'admin'}]})
  assert.equal((await h.employee('https://invalid.test')).status,403)
  assert.equal((await setup({members:[]}).employee()).status,403)
  assert.equal((await setup({members:[row,{...row,companyId:randomUUID()}]}).employee()).status,409)
  assert.equal((await setup({live:false}).employee()).status,401)
  assert.deepEqual(await (await h.employee()).json(),row)
  const {safeHubReturnPath} = loadStockModule('hub-return-path.ts',{'@/lib/stock-purchase-policy':stockPolicyFixture})
  assert.equal(safeHubReturnPath('/hub/stock/entry'),'/hub/stock/entry')
  for (const path of ['/hub/stock/entry?next=/', '/hub/stock/team?company='+workspace.companyId, '//invalid.test']) assert.equal(safeHubReturnPath(path),null)
})

test('suspended renewal only allows the verified Owner to reduce seats on the same Company', async () => {
  const suspended = setup({rows:[{...workspace, activation:'suspended'}]})
  const send = async (h, command, companyId=workspace.companyId) => (await h.team.POST(new Request(teamUrl,{
    method:'POST', headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({reduction:true,companyId,command}),
  }))).json()
  const read = {action:'read'}
  assert.equal((await send(setup(),read)).status,'denied')
  assert.equal((await send(setup({live:false}),read)).status,'session')
  assert.equal((await send(suspended,read,randomUUID())).status,'denied')
  const view=await send(suspended,read)
  assert.equal(view.status,'ready')
  assert.equal(view.data.canInvite,false)
  const target={membershipId,commandId,expectedRevision:2}
  for (const command of [{action:'invite',role:'admin',email:'other@example.test',commandId},
    {...target,action:'role',role:'staff'},{...target,action:'revoke',confirm:false}]) {
    assert.equal((await send(suspended,command)).status,'denied')
  }
  assert.equal(suspended.calls.length,0)
  assert.equal((await send(suspended,{...target,action:'revoke',confirm:true})).status,'saved')
  assert.equal((await send(suspended,{action:'cancel',inviteId:randomUUID(),commandId})).status,'saved')
  assert.deepEqual(suspended.calls.map(call=>call.name),['change','cancel'])
})

test('employee login returns to the Stock login page without forwarding selectors or location input', () => {
  const entry = loadStockModule('../app/hub/stock/entry/route.ts', {'@/lib/stock-active-protocol':active})
  const response = entry.GET(new Request(active.ACTIVE_CORE_ORIGIN+'/hub/stock/entry?next=https://invalid.test'))
  assert.equal(response.status,303)
  assert.equal(response.headers.get('location'),origin+'/login/karyawan?verified=1')
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  assert.equal(response.headers.get('referrer-policy'),'no-referrer')
})
