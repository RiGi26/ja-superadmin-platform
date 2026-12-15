import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadStockModule, stockCatalogFixture, stockPolicyFixture } from './stock-self-payment-unit-harness.mjs'

const hub = 'https://hub.webzoka.com'
const target = 'https://app.sandbox.midtrans.com/snap/v4/synthetic'
const plans = stockCatalogFixture.APPROVED_OFFERS.filter(o => o.platform === 'stock')
const input = { companyId: 'a8473329-f154-4858-bb87-1051a02d225e', instanceId: 'b32c8437-8bce-4334-b8c5-e9e840a47bfe', planId: plans[0].id }

function checkout({ env = {}, invoice = {}, customer = true, save = true, redirect = target, deny = '' } = {}) {
  const calls = []
  const admin = { rpc: async (name, args) => {
    calls.push({ name, args })
    if (deny === name) return { error: { message: 'internal error' } }
    if (name === 'core_v2_billing_start_sandbox') return { data: {
      invoiceId: 'fb56f35d-336a-4dda-92ce-5b30a4994db2', orderId: 'WZ08-SUB-2026-ABCD1234-MON',
      amount: 149000, mode: 'sandbox', dispatch: true, redirectUrl: null, ...invoice,
    } }
    if (name === 'core_v2_billing_save_redirect') return { data: save }
    return { data: {} }
  } }
  const api = loadStockModule('stock-checkout-v2.ts', {
    '@/lib/supabase/server': { createClient: async () => ({}) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/stock-managed-customer': { verifyManagedStockCustomer: async () => ({
      subject: 'synthetic', session: 'synthetic', customer, until: new Date(Date.now()+20000).toISOString(),
    }) },
    '@/lib/plan-catalog': stockCatalogFixture,
    '@/lib/stock-purchase-policy': stockPolicyFixture,
    '@/lib/midtrans': { midtransConfigForMode: mode => {
      assert.equal(mode, 'sandbox')
      return { serverKey: 'synthetic-api', snapApiUrl: 'https://sandbox.invalid' }
    } },
  }, {
    process: { env: {
      STOCK_MANAGED_SANDBOX_ENABLED: 'true', BILLING_SANDBOX_UAT_ENABLED: 'true', HUB_GOOGLE_PUBLIC_ENABLED: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'https://mcvekinhgcqygfddyifs.supabase.co', WEBZOKA_HUB_APP_URL: hub,
      MIDTRANS_SERVER_KEY_SANDBOX: 'synthetic-api', MIDTRANS_SIGNATURE_SECRET_SANDBOX: 'synthetic-sign',
      BILLING_SYNC_SECRET: 's'.repeat(32), ...env,
    } },
    fetch: async (url, args) => {
      calls.push({ name: 'snap', url, args })
      return Response.json({ redirect_url: redirect })
    },
  })
  return { run: api.startManagedStockCheckout, calls }
}

test('Basic and Pro use their issued monthly price and save the Sandbox redirect before returning it', async () => {
  assert.deepEqual(Array.from(plans, p => p.price), [149000,359000])
  for (const plan of plans) {
    const { run, calls } = checkout({ invoice: { amount: plan.price } })
    const result = await run({ ...input, planId: plan.id })
    assert.equal(result.redirectUrl, target)
    assert.deepEqual(calls.map(c => c.name), ['core_v2_billing_start_sandbox','snap','core_v2_billing_save_redirect'])
    assert.equal(calls[0].args.p_reservation, input.instanceId)
    assert.equal(calls[0].args.p_plan, plan.id)
    assert.equal(calls[1].args.headers['X-Override-Notification'], hub + '/api/billing/webhook')
    assert.equal(JSON.parse(calls[1].args.body).transaction_details.gross_amount, plan.price)
    assert.equal(calls[2].args.p_redirect, target)
    assert.equal(calls[2].args.p_invoice, result.invoiceId)
  }
})

test('closed configuration, mismatched environment and non-customer stop before any mutation', async () => {
  for (const env of [{ STOCK_MANAGED_SANDBOX_ENABLED: undefined }, { MIDTRANS_SIGNATURE_SECRET_SANDBOX: '' },
    { MIDTRANS_SIGNATURE_SECRET_SANDBOX: 'synthetic-api' }, { WZ05_HOSTED_BASIC_ENABLED: 'true' },
    { MIDTRANS_SERVER_KEY_PRODUCTION: 'other' }, { NEXT_PUBLIC_SUPABASE_URL: 'https://other.invalid' },
    { WEBZOKA_HUB_APP_URL: 'https://other.invalid' }, { BILLING_SYNC_SECRET: '' }, null]) {
    const h = checkout(env ? { env } : { customer: false })
    assert.equal((await h.run(input)).ok, false)
    assert.equal(h.calls.length, 0)
  }
})

test('managed checkout stops when the authenticated session changes', async () => {
  const h = checkout()
  assert.equal((await h.run(input, { subject: 'synthetic', session: 'other' })).status, 401)
  assert.equal(h.calls.length, 0)
})

test('invalid contracts and denied ownership never reach the gateway', async () => {
  for (const invoice of [{ amount: 359000 }, { mode: 'production' }, { dispatch: undefined },
    { orderId: 'WZ05-SUB-2026-ABCD1234-MON' }, { invoiceId: null }, { redirectUrl: target }, null]) {
    const h = checkout(invoice ? { invoice } : { deny: 'core_v2_billing_start_sandbox' })
    const result = await h.run(input)
    assert.equal(result.ok, false)
    assert.doesNotMatch(result.error, /internal error/)
    assert.equal(h.calls.some(c => c.name === 'snap'), false)
  }
})

test('replay resumes an existing order or waits for reconciliation without resending it', async () => {
  for (const redirectUrl of [target, null, 'https://app.midtrans.com/snap/v4/other']) {
    const h = checkout({ invoice: { dispatch: false, redirectUrl } })
    assert.equal((await h.run(input)).ok, redirectUrl === target)
    assert.equal(h.calls.some(c => c.name === 'snap'), false)
  }
})

test('invalid gateway URL and persistence failure never issue a redirect', async () => {
  for (const options of [{ redirect: 'https://other.invalid/snap/v4/foo' }, { save: false }]) {
    const h = checkout(options)
    assert.equal((await h.run(input)).ok, false)
    assert.equal(h.calls.filter(c => c.name === 'snap').length, 1)
  }
})
