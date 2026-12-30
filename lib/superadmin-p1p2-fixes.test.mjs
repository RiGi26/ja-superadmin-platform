// Offline unit tests covering P1/P2 audit fixes on Superadmin (PR #62-64):
// 1. P1: /api/billing/callback/duitku bypasses login gate in proxy.ts while
//        admin billing routes stay protected.
// 2. P1: Duitku adapter supports Vercel prefix env vars (DUITKU_SANDBOX_* /
//        DUITKU_PRODUCTION_*) without cross-mode leakage.
// 3. P2: Dashboard KPI counts pending invoices/onboarding via count:'exact'
//        rather than bounded .length (max 8).
// 4. P2: Manual tenant portal sync reports explicit delivery failure (HTTP 502)
//        when upstream portal rejects or fails.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(relPath, deps = {}, globals = {}) {
  const mod = { exports: {} }
  const source = readFileSync(join(root, relPath), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(
    code,
    {
      module: mod,
      exports: mod.exports,
      Buffer,
      URL,
      URLSearchParams,
      Date,
      AbortSignal,
      console: { warn: () => {}, error: () => {} },
      process: { env: globals.env ?? {} },
      fetch: globals.fetch,
      require(name) {
        if (name === 'node:crypto' || name === 'crypto') return { ...crypto, default: crypto }
        if (name in deps) return deps[name]
        throw new Error(`Unexpected dependency: ${name}`)
      },
    },
    { filename: relPath },
  )
  return mod.exports
}

test('P1: proxy.ts allows /api/billing/callback/duitku anonymously and still blocks /api/billing/checkout', async () => {
  const hubNav = loadTs('lib/hub-navigation.ts')
  let claimsCalled = 0
  const NextResponse = {
    next: () => ({ type: 'next', status: 200 }),
    redirect: (url) => ({ type: 'redirect', status: 307, location: String(url) }),
  }
  const { proxy } = loadTs(
    'proxy.ts',
    {
      'next/server': { NextResponse },
      '@supabase/ssr': {
        createServerClient: () => ({
          auth: {
            getClaims: async () => {
              claimsCalled += 1
              return { data: { claims: null } }
            },
          },
        }),
      },
      '@/lib/superadmin': { isSuperadminEmail: () => false },
      '@/lib/hub-navigation': hubNav,
    },
    {
      env: {
        NODE_ENV: 'production',
        NEXT_PUBLIC_SUPABASE_URL: 'https://core.invalid',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
      },
    },
  )

  const makeReq = (path) => ({
    url: `https://superadmin.webzoka.com${path}`,
    nextUrl: new URL(`https://superadmin.webzoka.com${path}`),
    headers: new Map([['host', 'superadmin.webzoka.com']]),
    cookies: { getAll: () => [] },
  })

  const callbackRes = await proxy(makeReq('/api/billing/callback/duitku'))
  assert.equal(callbackRes.type, 'next')
  assert.equal(claimsCalled, 0)

  const checkoutRes = await proxy(makeReq('/api/billing/checkout'))
  assert.equal(checkoutRes.type, 'redirect')
  assert.match(checkoutRes.location, /\/login$/)
  assert.equal(claimsCalled, 1)
})

test('P1: Duitku adapter accepts DUITKU_SANDBOX_* and DUITKU_PRODUCTION_* env aliases without cross-mode leak', () => {
  const duitku = loadTs(
    'lib/payments/duitku.ts',
    { '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('unused') } } },
    {
      env: {
        DUITKU_SANDBOX_MERCHANT_CODE: 'DS-PREFIX',
        DUITKU_SANDBOX_API_KEY: 'sb-prefix-key',
      },
    },
  )

  const keyStatus = duitku.getDuitkuKeyStatus()
  assert.equal(keyStatus.sandbox, true)
  assert.equal(keyStatus.production, false)
  const cfg = duitku.duitkuConfigForMode('sandbox')
  assert.equal(cfg.merchantCode, 'DS-PREFIX')
  assert.equal(cfg.apiKey, 'sb-prefix-key')
  assert.throws(() => duitku.duitkuConfigForMode('production'), /DUITKU_PRODUCTION_MERCHANT_CODE/)

  const sig = duitku.signDuitkuCallback({
    merchantCode: 'DS-PREFIX',
    amount: '359000',
    merchantOrderId: 'WZ-TEST-1',
    apiKey: 'sb-prefix-key',
  })
  assert.equal(
    duitku.verifyDuitkuCallbackSignature({
      mode: 'sandbox',
      payload: {
        merchantCode: 'DS-PREFIX',
        amount: '359000',
        merchantOrderId: 'WZ-TEST-1',
        resultCode: '00',
        signature: sig,
      },
    }),
    true,
  )
  assert.equal(
    duitku.verifyDuitkuCallbackSignature({
      mode: 'production',
      payload: {
        merchantCode: 'DS-PREFIX',
        amount: '359000',
        merchantOrderId: 'WZ-TEST-1',
        resultCode: '00',
        signature: sig,
      },
    }),
    false,
  )
})

test('P1: Duitku migration enforces FORCE RLS and revokes anon/authenticated access on webhook_logs', () => {
  const sql = readFileSync(
    join(root, 'supabase/migrations/core_db/20261229230000_billing_duitku_gateway.sql'),
    'utf8',
  )
  assert.match(sql, /alter table public\.webhook_logs enable row level security;/i)
  assert.match(sql, /alter table public\.webhook_logs force row level security;/i)
  assert.match(sql, /revoke all on public\.webhook_logs from anon, authenticated;/i)
})

test('P2: Dashboard page queries exact counts for pending invoices and onboarding queue', () => {
  const src = readFileSync(join(root, 'app/dashboard/page.tsx'), 'utf8')
  assert.match(src, /from\('subscription_invoices'\)[\s\S]*?count:\s*'exact'/)
  assert.match(src, /pendingInvoicesTotal/)
  assert.match(src, /label:\s*'Invoice Pending',\s*value:\s*pendingInvoicesTotal/)
  assert.doesNotMatch(src, /label:\s*'Invoice Pending',\s*value:\s*pendingInvoices\.length/)
})

test('P2: syncStockTenant and manual sync route surface upstream HTTP failures instead of returning ok:true', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111'
  const fakeDb = {
    from(table) {
      if (table === 'tenants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: tenantId, slug: 'toko-uji', platform: 'stock', status: 'active', plan_tier: 'pro' },
              }),
            }),
          }),
        }
      }
      if (table === 'tenant_subscriptions') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: { status: 'active', plan_id: null, current_period_end: null, trial_ends_at: null },
                  }),
                }),
              }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { max_users: 5 } }),
            }),
          }),
        }),
      }
    },
  }

  let mockStatus = 500
  const stockSync = loadTs(
    'lib/stock-sync.ts',
    { '@/lib/supabase/admin': { createAdminClient: () => fakeDb } },
    {
      env: { BILLING_SYNC_SECRET: 's'.repeat(40), STOCK_URL: 'https://business.invalid' },
      fetch: async () => ({ ok: mockStatus >= 200 && mockStatus < 300, status: mockStatus, text: async () => 'boom' }),
    },
  )

  const failed = await stockSync.syncStockTenant(tenantId, 'manual_superadmin_sync')
  assert.equal(failed.ok, false)
  assert.equal(failed.status, 500)

  mockStatus = 200
  const ok = await stockSync.syncStockTenant(tenantId, 'manual_superadmin_sync')
  assert.equal(ok.ok, true)
  assert.equal(ok.status, 200)

  let isAdmin = true
  let nextSyncResult = { ok: false, platform: 'stock', status: 503, error: 'Portal Stock menolak sinkronisasi (HTTP 503).' }
  const route = loadTs('app/api/admin/tenants/[id]/sync/route.ts', {
    'next/server': {
      NextResponse: {
        json: (body, init) => ({ status: init?.status ?? 200, body }),
      },
    },
    '@/lib/auth': { verifySuperadmin: async () => isAdmin },
    '@/lib/supabase/admin': { createAdminClient: () => fakeDb },
    '@/lib/lms-sync': { syncTenantPortal: async () => nextSyncResult },
  })

  const failResp = await route.POST({}, { params: Promise.resolve({ id: tenantId }) })
  assert.equal(failResp.status, 502)
  assert.equal(failResp.body.ok, false)
  assert.equal(failResp.body.upstream_status, 503)

  nextSyncResult = { ok: true, platform: 'stock', status: 200 }
  const okResp = await route.POST({}, { params: Promise.resolve({ id: tenantId }) })
  assert.equal(okResp.status, 200)
  assert.equal(okResp.body.ok, true)

  isAdmin = false
  const deniedResp = await route.POST({}, { params: Promise.resolve({ id: tenantId }) })
  assert.equal(deniedResp.status, 401)
})
