import assert from 'node:assert/strict'
import { test } from 'node:test'
import crypto from 'node:crypto'
import { loadStockModule, stockCatalogFixture, stockPolicyFixture } from './stock-self-payment-unit-harness.mjs'
import { loadPricingServer } from './pricing-unit-harness.mjs'

const now = Date.parse('2026-12-14T05:00:00Z')
const env = {
  WZ05_HOSTED_BASIC_ENABLED: 'true', BILLING_SANDBOX_UAT_ENABLED: 'true', HUB_GOOGLE_PUBLIC_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://mcvekinhgcqygfddyifs.supabase.co', WEBZOKA_HUB_APP_URL: 'https://hub.webzoka.com',
  WZ05_SANDBOX_UNTIL: new Date(now + 3600_000).toISOString(), BILLING_SYNC_SECRET: 'f'.repeat(64),
  WZ05_HOSTED_DATABASE_URL: 'postgresql://wz05_hosted_basic_executor.mcvekinhgcqygfddyifs:' + 'b'.repeat(64) +
    '@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres',
  MIDTRANS_SERVER_KEY_SANDBOX: 'fake', WZ05_HOSTED_CA_BASE64: 'ZmFrZQ==',
  MIDTRANS_SIGNATURE_SECRET_SANDBOX: 'synthetic-only-signature-secret',
}
function runtime(changes = {}, time = now) {
  const globals = { process: { env: { ...env, ...changes } }, Date: class extends Date { static now() { return time } } }
  return { globals, hosted: loadStockModule('./wz05-hosted.ts', {}, globals) }
}

test('hosted webhook isolates Basic orders and schedules delivery only after verified settlement', async () => {
  const order = 'WZ05-SUB-2026-ABCDEF12-MON'
  const amount = '149000.00'
  const invoiceId = crypto.randomUUID()
  const transaction = crypto.randomUUID()
  const { globals } = runtime()
  let status = 'pending'
  let closed = false
  const calls = []
  const tasks = []
  const dependencies = {
    crypto: { default: crypto },
    'next/server': { NextResponse: Response, after: task => tasks.push(task) },
    '@/lib/supabase/admin': { createAdminClient: () => assert.fail('legacy lookup') },
    '@/lib/billing': {}, '@/lib/verified-subscription-payment': {},
    '@/lib/stock-billing-v2-webhook': { applyManagedBillingNotification: () => assert.fail('managed lookup') },
    '@/lib/stock-purchase-policy': stockPolicyFixture, '@/lib/plan-catalog': stockCatalogFixture,
    '@/lib/wz05-core-transport': {
      wz05CorePreparationEnabled: () => true,
      executeWz05CoreOperation: async (operation, args) => {
        calls.push(operation)
        assert.equal(args[0], order)
        if (operation === 'invoice' && closed) return { data: null }
        if (operation === 'invoice' || operation === 'closedOrder') {
          return { data: { midtrans_order_id: order, midtrans_mode: 'sandbox', amount: 149000 } }
        }
        if (operation === 'reconcileClosed') {
          assert.equal(args[1], transaction)
          return { data: { state: 'reconciliation' } }
        }
        assert.equal(operation, 'recordPayment')
        assert.deepEqual([...args], [order, status, transaction, 149000])
        return { data: { state: status === 'pending' ? 'pending' : 'paid', invoiceId } }
      },
    },
    '@/lib/stock-paid-activation': { deliverWz05PaidActivation: id => calls.push(id) },
  }
  globals.fetch = async url => {
    assert.equal(url, 'https://api.sandbox.midtrans.com/v2/' + order + '/status')
    calls.push('status')
    return Response.json({ order_id: order, gross_amount: amount, currency: 'IDR', status_code: status === 'pending' ? '201' : '200',
      transaction_status: status, transaction_id: transaction, payment_type: 'bank_transfer', va_numbers: [{ bank: 'bca' }] })
  }
  for (const name of ['midtrans', 'midtrans-payment', 'billing-sandbox-uat', 'wz05-trial-offer', 'wz05-sandbox-billing']) {
    dependencies['@/lib/' + name] = loadStockModule('./' + name + '.ts', dependencies, globals)
  }
  const route = loadStockModule('../app/api/billing/webhook/route.ts', dependencies, globals)
  const submit = signature => route.POST(new Request('https://hub.webzoka.com/api/billing/webhook', {
    method: 'POST', body: JSON.stringify({ order_id: order, status_code: '200', gross_amount: amount,
      signature_key: signature, transaction_status: 'settlement' }),
  }))
  const sign = key => crypto.createHash('sha512').update(order + '200' + amount + key).digest('hex')
  const valid = sign(env.MIDTRANS_SIGNATURE_SECRET_SANDBOX)
  assert.equal((await submit(sign(env.MIDTRANS_SERVER_KEY_SANDBOX))).status, 404)
  assert.equal((await submit('invalid')).status, 404)
  assert.deepEqual(calls, [])
  assert.equal((await submit(valid)).status, 200)
  assert.deepEqual(calls, ['invoice', 'status', 'recordPayment'])
  assert.equal(tasks.length, 0)
  status = 'settlement'
  assert.equal((await submit(valid)).status, 200)
  assert.equal(tasks.length, 1)
  await tasks[0]()
  assert.deepEqual(calls.slice(3), ['invoice', 'status', 'recordPayment', invoiceId])
  closed = true
  calls.length = 0
  tasks.length = 0
  assert.equal((await submit(valid)).status, 200)
  assert.deepEqual(calls, ['invoice', 'closedOrder', 'status', 'reconcileClosed'])
  assert.equal(tasks.length, 0)
  status = 'pending'
  calls.length = 0
  assert.equal((await submit(valid)).status, 404)
  assert.deepEqual(calls, ['invoice', 'closedOrder', 'status'])
  assert.equal(tasks.length, 0)
})

test('hosted mode is restricted to the exact realm, Basic, Sandbox and a finite time', () => {
  assert.equal(runtime().hosted.hostedBasicEnabled(), true)
  for (const changes of [{ WZ05_HOSTED_BASIC_ENABLED: undefined }, { WZ05_SANDBOX_TIER: 'pro' },
    { NEXT_PUBLIC_SUPABASE_URL: 'https://other.invalid' }, { WEBZOKA_HUB_APP_URL: 'http://localhost:3000' },
    { CODESPACE_NAME: 'other' }, { MIDTRANS_SERVER_KEY_PRODUCTION: 'fake' }, { WZ05_SANDBOX_UNTIL: 'invalid' },
    { WZ05_SANDBOX_UNTIL: new Date(now + 7 * 3600_000).toISOString() }, { BILLING_SYNC_SECRET: '' },
    { HUB_GOOGLE_PUBLIC_ENABLED: 'false' }, { WZ05_HOSTED_CA_BASE64: undefined }]) {
    assert.equal(runtime(changes).hosted.hostedBasicEnabled(), false)
  }
  assert.equal(runtime({}, now + 3600_000).hosted.hostedBasicEnabled(), false)
  for (const value of [undefined, '   ', env.MIDTRANS_SERVER_KEY_SANDBOX]) {
    assert.equal(runtime({ MIDTRANS_SIGNATURE_SECRET_SANDBOX: value }).hosted.hostedBasicEnabled(), false)
  }
})

test('only a live Google session reaches the scoped customer catalog', async () => {
  for (const live of [null, false, true]) {
    const calls = []
    const createClient = async () => ({ rpc(name) {
      calls.push(name)
      return { abortSignal: async () => ({ data: name === 'hub_google_session_is_live' ? live : [{ id: 'approved' }] }) }
    } })
    const server = loadPricingServer(() => assert.fail(), undefined, undefined, { createClient, env, clock: runtime().globals.Date })
    const rows = await server.readCatalogPlans('stock')
    assert.equal(rows?.length ?? 0, live ? 1 : 0)
    assert.deepEqual(calls, live ? ['hub_google_session_is_live', 'wz05_read_stock_catalog'] : ['hub_google_session_is_live'])
  }
})

test('hosted executor binds values, rejects wrong role or certificate, and never dispatches Pro', async () => {
  for (const scenario of ['ok','bad-cert','bad-role','untrusted']) {
    const { globals, hosted } = runtime(scenario === 'bad-role' ?
      { WZ05_HOSTED_DATABASE_URL: env.WZ05_HOSTED_DATABASE_URL.replace('wz05_hosted_basic_executor','wz02_basic_core_executor') } : {})
    const calls = []
    const transport = loadStockModule('./wz05-core-transport.ts', {
      'node:crypto': { X509Certificate: class {
        fingerprint256 = scenario === 'bad-cert' ? 'invalid' :
          '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA'
      } },
      'node:fs': {}, 'node:module': {}, '@/lib/wz05-hosted': hosted,
      '@/lib/wz05-trial-offer': { wz06RenewalRuntime: () => false },
      postgres: { default: (_url, config) => ({ unsafe: async (statement, params) => {
        calls.push({ statement, params, config })
        return [{ trusted: scenario !== 'untrusted', data: true }]
      } }) },
    }, globals)
    const result = await transport.executeWz05CorePreparation({ p_company: 'synthetic-company' }, { accessGranted: false })
    assert.equal(result.data, scenario === 'ok' ? true : null)
    assert.equal((await transport.executeWz05CoreOperation('claimProOrder', [])).data, null)
    assert.equal(calls.length, ['ok','untrusted'].includes(scenario) ? 1 : 0)
    if (calls.length) {
      assert.match(calls[0].statement, /wz05_fresh_hub\.confirm_hosted_basic\(/)
      assert.match(calls[0].statement, /session_user='wz05_hosted_basic_executor'/)
      assert.doesNotMatch(calls[0].statement, /synthetic-company/)
      assert.equal(calls[0].params[9], env.WZ05_SANDBOX_UNTIL)
      assert.equal(calls[0].config.ssl.rejectUnauthorized, true)
    }
  }
})
