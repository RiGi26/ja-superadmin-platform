import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { loadPricingPolicy } from './pricing-unit-harness.mjs'

const policy = loadPricingPolicy()
const offer = policy.APPROVED_OFFERS.find(item => item.platform === 'stock' && item.publicTier === 'basic')
const plan = { id: offer.id, platform: offer.platform, tier: offer.tier, public_tier: offer.publicTier,
  tier_display_name: offer.name, price_monthly: offer.price, price_yearly: null, offer_version: policy.BASIC_PRO_VERSION,
  allowed_periods: ['monthly'], entitlement_contract: offer.contract, is_active: false, is_for_sale: false }
const env = { BILLING_SANDBOX_UAT_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://hxhusfkrlafxdnyasmsu.supabase.co', WEBZOKA_HUB_APP_URL: 'https://hub.webzoka.com' }
const codespace = 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp'
const devCallback = `https://${codespace}-41805.app.github.dev/api/midtrans/wz05`
const devEnv = { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://mcvekinhgcqygfddyifs.supabase.co',
  WEBZOKA_HUB_APP_URL: 'http://localhost:3000', CODESPACE_NAME: codespace, WZ05_SANDBOX_CALLBACK_URL: devCallback,
  WZ05_SANDBOX_UNTIL: '2026-12-25T09:27:00Z', MIDTRANS_SERVER_KEY_SANDBOX: 'SYNTHETIC_TEST_KEY' }
class UnitDate extends Date {
  static now() { return Date.parse('2026-11-26T00:00:00Z') }
}

function load(environment = env, answer = true, error = null, company = false) {
  const calls = [], fixture = { exports: {} }
  const require = name => {
    if (name === 'server-only') return {}
    if (name === '@/lib/plan-catalog') return policy
    if (name === '@/lib/stock-purchase-policy') return { STOCK_PAID_BILLING_RUNTIME_ENABLED: company }
    if (name === '@/lib/supabase/admin') return { createAdminClient: () => ({ rpc: (name, args) => {
      calls.push({ name, args }); return { abortSignal: async () => ({ data: name === 'stock_billing_sandbox_allowed' ? company : answer, error }) }
    } }) }
    throw new Error('Unexpected import: ' + name)
  }
  const code = ts.transpileModule(readFileSync(new URL('./billing-sandbox-uat.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(code, { module: fixture, exports: fixture.exports, require, AbortSignal, Date: UnitDate, process: { env: environment } })
  return { ...fixture.exports, calls }
}

test('an environment flag alone never authorizes a Sandbox purchase', async () => {
  for (const [answer, error] of [[false, null], [null, null], [true, { message: 'Denied' }]]) {
    const h = load(env, answer, error)
    const value = await h.prepareSandboxCheckoutPlan(plan, 'SYNTHETIC-TENANT')
    assert.equal(value.sandboxUat, false)
    assert.equal(value.plan.is_active, false)
    assert.equal(policy.basicProEnabled('true'), false)
  }
})

test('only the exact realm, application and approved Stock contract reach the private gate', async () => {
  for (const environment of [{}, { ...env, BILLING_SANDBOX_UAT_ENABLED: 'false' }, { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://foreign.invalid' }, { ...env, WEBZOKA_HUB_APP_URL: 'https://foreign.invalid' }]) {
    const h = load(environment)
    assert.equal(await h.sandboxPurchaseAllowed(plan, 'SYNTHETIC-TENANT'), false)
    assert.equal(h.calls.length, 0)
  }
  for (const changed of [{ ...plan, platform: 'lms' }, { ...plan, price_monthly: 1 }, { ...plan, id: 'foreign' }]) {
    const h = load()
    assert.equal(await h.sandboxPurchaseAllowed(changed, 'SYNTHETIC-TENANT'), false)
    assert.equal(h.calls.length, 0)
  }
})

test('a fresh database permission produces a request-local view without changing the plan or release fuse', async () => {
  const h = load()
  const before = JSON.stringify(plan)
  const value = await h.prepareSandboxCheckoutPlan(plan, 'SYNTHETIC-TENANT')
  assert.equal(value.sandboxUat, true)
  assert.equal(value.plan.is_active, true)
  assert.equal(value.plan.is_for_sale, true)
  assert.equal(JSON.stringify(plan), before)
  assert.equal(h.calls[0].name, 'billing_sandbox_uat_allowed')
  assert.equal(h.calls[0].args.p_tenant, 'SYNTHETIC-TENANT')
  assert.equal(policy.basicProEnabled('true'), false)
  assert.equal(h.sandboxNotificationHeaders(true)['X-Override-Notification'], 'https://hub.webzoka.com/api/billing/webhook')
  assert.equal(Object.keys(h.sandboxNotificationHeaders(false)).length, 0)
})

test('Company sandbox uses its separate finite DB cohort while the legacy cohort stays unchanged', async () => {
  const company = load(env, false, null, true)
  assert.equal(await company.sandboxPurchaseAllowed(plan, 'SYNTHETIC-COMPANY-TENANT'), true)
  assert.deepEqual(company.calls.map(call => call.name), ['billing_sandbox_uat_allowed', 'stock_billing_sandbox_allowed'])
  assert.equal(policy.basicProEnabled('true'), false)
  assert.equal(await load(env, false, { message: 'Unavailable' }, true).sandboxPurchaseAllowed(plan, 'SYNTHETIC-COMPANY-TENANT'), false)
})

test('hosted E1 never falls back to the legacy billing cohort or legacy return URL', async () => {
  const h = load({ ...env, NEXT_PUBLIC_SUPABASE_URL: devEnv.NEXT_PUBLIC_SUPABASE_URL }, true, null, true)
  assert.equal(await h.sandboxPurchaseAllowed(plan, 'SYNTHETIC-E1-TENANT'), true)
  assert.equal(await h.sandboxBillingReturnUrl('SYNTHETIC-E1-TENANT', null), null)
  assert.deepEqual(h.calls.map(call => call.name), ['stock_billing_sandbox_allowed'])
})

test('retained DEV uses just the Stock cohort and pins the exact isolated callback', async () => {
  const h = load(devEnv, true, null, true)
  assert.equal(await h.sandboxPurchaseAllowed(plan, 'SYNTHETIC-TENANT'), true)
  assert.deepEqual(h.calls.map(call => call.name), ['stock_billing_sandbox_allowed'])
  assert.equal(h.sandboxNotificationHeaders(true)['X-Override-Notification'], devCallback)
  assert.equal(await h.sandboxBillingReturnUrl('SYNTHETIC-TENANT', null), null)
  assert.equal(await load(devEnv, true).sandboxPurchaseAllowed(plan, 'SYNTHETIC-TENANT'), false)
})

test('retained DEV fails closed for unpinned callbacks, expired leases and cross-mode credentials', async () => {
  for (const change of [
    { WZ05_SANDBOX_CALLBACK_URL: undefined },
    { WZ05_SANDBOX_CALLBACK_URL: env.WEBZOKA_HUB_APP_URL + '/api/billing/webhook' },
    { WZ05_SANDBOX_CALLBACK_URL: devCallback + '?other=value' },
    { WZ05_SANDBOX_CALLBACK_URL: devCallback.replace('41805', '3000') },
    { CODESPACE_NAME: 'foreign-instance' },
    { WZ05_SANDBOX_UNTIL: '2026-11-25T00:00:00Z' },
    { WZ05_SANDBOX_UNTIL: '2026-12-25T09:27:01Z' },
    { MIDTRANS_SERVER_KEY_SANDBOX: ' ' },
    { MIDTRANS_SERVER_KEY: 'legacy' },
    { MIDTRANS_SERVER_KEY_PRODUCTION: 'production' },
  ]) {
    const h = load({ ...devEnv, ...change }, true, null, true)
    assert.equal(await h.sandboxPurchaseAllowed(plan, 'SYNTHETIC-TENANT'), false)
    assert.equal(h.calls.length, 0)
    assert.throws(() => h.sandboxNotificationHeaders(true), /SANDBOX_NOTIFICATION_TARGET_UNAVAILABLE/)
  }
})

test('retained DEV settlement is only for WZ-05 monthly sandbox orders', () => {
  const h = load(devEnv)
  assert.equal(h.isRetainedDevSandboxOrder('WZ05-SUB-2026-A123ABCD-MON', 'sandbox'), true)
  assert.equal(h.isRetainedDevSandboxOrder('WZ05-SUB-2026-A123ABCD-MON', 'production'), false)
  assert.equal(h.isRetainedDevSandboxOrder('WZ05-SUB-2026-A123ABCD-MON', null), false)
  assert.equal(h.isRetainedDevSandboxOrder('JA-SUB-2026-A123ABCD-MON', 'sandbox'), false)
  assert.equal(h.isRetainedDevSandboxOrder('WZ05-SUB-2026-A123ABCD-YR', 'sandbox'), false)
})
