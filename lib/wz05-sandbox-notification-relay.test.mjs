import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import { createWz05SandboxRelay } from './wz05-sandbox-notification-relay.mjs'

test('loopback relay passes only authentic, bounded WZ-05 Basic notifications and propagates retry', async t => {
  const signatureSecret = 'UNIT_SANDBOX_KEY'
  let time = Date.parse('2026-11-26T00:00:00Z')
  const until = time + 60000
  let available = true
  const forwarded = []
  const events = []
  const server = createWz05SandboxRelay({ signatureSecret, until, now: () => time, observe(...args) {
    events.push(args)
    if (args[0] === 'upstream_acknowledged') throw Error('Test diagnostic sink unavailable')
  }, async forward(raw) {
    forwarded.push(raw.toString())
    return available
  } })
  t.after(() => { server.close(); server.closeAllConnections() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}/api/midtrans/wz05`
  const notification = (order = 'WZ05-SUB-2026-A123ABCD-MON', amount = '149000.00') => {
    const status = '200'
    return { order_id: order, gross_amount: amount, status_code: status,
      signature_key: createHash('sha512').update(order + status + amount + signatureSecret).digest('hex') }
  }
  const post = (body, href = url, contentType = 'application/json') => fetch(href, {
    method: 'POST', headers: { 'Content-Type': contentType }, body,
  }).then(response => response.status)

  assert.equal((await fetch(url)).status, 404)
  assert.equal(await post(JSON.stringify(notification()), url + '?extra=1'), 404)
  assert.deepEqual(events, [])
  assert.equal(await post('{}', url, 'text/plain'), 415)
  assert.equal(await post('{'), 400)
  assert.equal(await post('x'.repeat(32769)), 413)
  assert.equal(await post(JSON.stringify({ ...notification(), signature_key: '0'.repeat(128) })), 403)
  assert.equal(await post(JSON.stringify(notification('JA-SUB-2026-A123ABCD-MON'))), 403)
  assert.equal(await post(JSON.stringify(notification(undefined, '359000.00'))), 403)
  assert.deepEqual(forwarded, [])

  const raw = JSON.stringify(notification())
  assert.equal(await post(raw), 200)
  available = false
  assert.equal(await post(raw), 503)
  assert.deepEqual(forwarded, [raw, raw])
  assert.deepEqual(events, [
    ['received'], ['content_type_denied'], ['received'], ['malformed_body'], ['received'], ['body_too_large'],
    ['received'], ['signature_denied'], ['received'], ['order_shape_denied'], ['received'], ['order_shape_denied'],
    ['received'], ['signature_verified'], ['upstream_acknowledged'],
    ['received'], ['signature_verified'], ['upstream_rejected'],
  ])
  time = until
  assert.equal(await post(raw), 404)
  assert.equal(forwarded.length, 2)
})

test('relay cannot start with an expired, excessive or incomplete lease', () => {
  const now = () => Date.parse('2026-11-26T00:00:00Z')
  const defaults = { now, until: now() + 60000, signatureSecret: 'UNIT_SANDBOX_KEY', forward: () => {} }
  for (const change of [{ until: now() }, { until: now() + 91 * 60000 }, { signatureSecret: '' }, { forward: null },
    { tier: 'growth' }, { tier: 'toString' }, { tier: 'pro', until: now() + 75 * 60000 + 1 }]) {
    assert.throws(() => createWz05SandboxRelay({ ...defaults, ...change }), /WZ05_RELAY_CONFIGURATION_DENIED/)
  }
})

test('a Pro relay lease only forwards the signed Pro amount', async t => {
  const signatureSecret = 'UNIT_PRO_SANDBOX_KEY'
  const now = () => Date.parse('2026-11-26T00:00:00Z')
  const events = []
  const server = createWz05SandboxRelay({ signatureSecret, now, until: now() + 60000, tier: 'pro',
    observe: event => events.push(event), forward: async () => true })
  t.after(() => { server.close(); server.closeAllConnections() })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/api/midtrans/wz05`
  async function post(amount) {
    const order = 'WZ05-SUB-2026-A123ABCD-MON'
    const signature = createHash('sha512').update(order + '200' + amount + signatureSecret).digest('hex')
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: order, status_code: '200', gross_amount: amount, signature_key: signature }) })
    return response.status
  }
  assert.equal(await post('149000.00'), 403)
  assert.equal(await post('359000.00'), 200)
  assert.deepEqual(events, ['received', 'order_shape_denied', 'received', 'signature_verified', 'upstream_acknowledged'])
})
