import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadStockModule } from './stock-self-payment-unit-harness.mjs'

const base = 'https://hub.example.invalid'
const request = bearer => new Request(`${base}/api/cron/subscription-lifecycle`, {
  headers: bearer ? { authorization: 'Bearer synthetic-cron-secret' } : {},
})
const row = (id, fields = {}) => ({ id, tenant_id: `tenant-${id}`, status: 'active',
  current_period_end: '2000-01-01T00:00:00Z', tenants: null, ...fields })

function cron({ rows = [], transitions = {}, mailError = null } = {}) {
  const authority = [], rpc = [], queued = [], synced = [], emailed = [], audit = [], legacyTokens = []
  const lookup = { select: () => lookup, eq: () => lookup, limit: () => lookup, maybeSingle: async () => ({ data: null, error: null }),
    insert: async events => { audit.push(...events); return { error: null } } }
  const admin = { from: table => {
    if (table === 'subscription_events') return lookup
    assert.equal(table, 'tenant_subscriptions')
    return { select: () => ({ in: async () => ({ data: rows, error: null }) }) }
  }, rpc: async (name, { p_subscription_id }) => {
    assert.equal(name, 'advance_subscription_lifecycle')
    rpc.push(p_subscription_id)
    return transitions[p_subscription_id] ?? { data: null, error: null }
  } }
  const route = loadStockModule('../app/api/cron/subscription-lifecycle/route.ts', {
    'next/server': { NextResponse: { json: (payload, init) => Response.json(payload, init) }, after: run => queued.push(run) },
    resend: { Resend: class { emails = { send: async (payload, options) => { emailed.push([payload, options]); return { error: mailError } } } } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/billing-link': { signBillingToken: tenant => { legacyTokens.push(tenant); return 'synthetic-legacy-token' } },
    '@/lib/lms-sync': { syncTenantPortal: (...args) => synced.push(args) },
    '@/lib/hub-app-url': { hubAppUrl: () => base },
    '@/lib/stock-paid-activation': { reconcileStockPaidActivations() {} },
    '@/lib/stock-authority-delivery': { reconcileStockAuthorityEvents: () => authority.push('reconcile') },
    '@/lib/stock-member-delivery': { reconcileStockMemberEvents() {} },
    '@/lib/stock-billing-authority': { managedStockBilling: async () => 'managed' },
  }, { process: { env: { CRON_SECRET: 'synthetic-cron-secret' } }, console: { warn() {}, error() {} } })
  return { get: route.GET, authority, rpc, queued, synced, emailed, audit, legacyTokens }
}

test('cron denies unsigned requests and syncs only committed subscription transitions', async () => {
  const h = cron({ rows: [row('renewed'), row('due'), row('failed'), row('grace', {
    status: 'past_due', grace_period_ends_at: '2099-01-01T00:00:00Z',
  })], transitions: {
    due: { data: 'subscription_past_due', error: null },
    failed: { data: null, error: { code: 'synthetic-failure' } },
  } })
  assert.equal((await h.get(request(false))).status, 401)
  assert.equal(h.queued.length, 0)
  const response = await h.get(request(true))
  assert.equal(response.status, 503)
  assert.deepEqual(h.rpc, ['renewed', 'due', 'failed'])
  assert.deepEqual(await response.json(), { checked: 4, reminders: 0, past_due: 1, suspended: 0, transition_errors: 1 })
  assert.deepEqual(h.synced, [])
  for (const run of h.queued) await run()
  assert.deepEqual(h.authority, ['reconcile'])
  assert.deepEqual(h.synced, [['tenant-due', 'subscription_past_due']])
})

test('managed Stock reminders lead to Owner billing and record only successful sends', async () => {
  const end = new Date(Date.now() + 30 * 60_000).toISOString()
  const rows = [row('reminder', { current_period_end: end, tenants: { name: 'Test Stock', email: 'owner@example.invalid', platform: 'stock' } })]
  for (const mailError of [null, { message: 'synthetic-send-failure' }]) {
    const h = cron({ rows, mailError })
    const result = await h.get(request(true))
    assert.equal(result.status, 200)
    assert.equal((await result.json()).reminders, mailError ? 0 : 1)
    assert.equal(h.audit.length, mailError ? 0 : 1)
    assert.equal(h.emailed.length, 1)
    assert.ok(h.emailed[0][0].html.includes(`${base}/hub/account?view=billing`))
    assert.equal(h.emailed[0][1].idempotencyKey, `subscription-reminder/tenant-reminder/${end}/1`)
    assert.deepEqual(h.legacyTokens, [])
  }
})
