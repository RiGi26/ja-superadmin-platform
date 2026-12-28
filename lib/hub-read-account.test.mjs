import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { loadStockModule } from './stock-self-payment-unit-harness.mjs'

const origin = 'https://core.example.test'
const subject = '00000000-0000-4000-8000-000000000101'
const session = '00000000-0000-4000-8000-000000000102'
const company = '00000000-0000-4000-8000-000000000103'
const reservation = '00000000-0000-4000-8000-000000000104'
const coreTenant = '00000000-0000-4000-8000-000000000105'
const stockTenant = '00000000-0000-4000-8000-000000000106'
const ownedRow = {
  companyId: company,
  companyName: 'Synthetic Store',
  reservationId: reservation,
  coreTenantId: coreTenant,
  ownerId: subject,
  stockTenantId: stockTenant,
  accessProtocol: 'membership',
  activation: 'active',
  hasPaidContract: true,
  subscription: { planId: '00000000-0000-4000-8000-000000000107', status: 'active', expiresAt: '2027-01-01T00:00:00Z' },
  invoices: [],
}

function harness(options = {}) {
  const calls = []
  let sessionReads = 0
  const nowSec = Math.floor(Date.now() / 1000)
  const user = options.user === undefined
    ? {
        id: subject,
        email: options.operator ? 'operator@example.test' : 'customer@example.test',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        is_anonymous: false,
        identities: [{ provider: 'google' }],
        user_metadata: { full_name: 'Owner Test' },
      }
    : options.user
  const claims = {
    iss: origin + '/auth/v1',
    aud: 'authenticated',
    role: 'authenticated',
    sub: subject,
    session_id: session,
    iat: nowSec - 10,
    exp: nowSec + 300,
    ...options.claims,
  }
  const db = {
    auth: {
      getSession: async () => {
        sessionReads++
        calls.push(['getSession', sessionReads])
        if (options.noToken) return { data: { session: null }, error: null }
        const token = options.changeToken && sessionReads > 1 ? 'changed' : 'synthetic-token'
        return { data: { session: { access_token: token } }, error: options.sessionError ?? null }
      },
      getUser: async (token) => {
        calls.push(['getUser', token])
        return options.userError
          ? { data: { user: null }, error: { status: 401 } }
          : { data: { user }, error: null }
      },
      getClaims: async (token) => {
        calls.push(['getClaims', token])
        return options.claimsError
          ? { data: null, error: { status: 401 } }
          : { data: { claims }, error: null }
      },
    },
    from(table) {
      calls.push(['from', table])
      const chain = {
        select() { return chain },
        eq() { return chain },
        limit() { return chain },
        async maybeSingle() {
          if (options.legacyTenantId) return { data: { tenant_id: options.legacyTenantId }, error: null }
          return { data: null, error: options.legacyError ?? { code: '42501' } }
        },
      }
      return chain
    },
    rpc(name) {
      return {
        setHeader(header, value) {
          assert.equal(header, 'Authorization')
          assert.equal(value, 'Bearer synthetic-token')
          return {
            async abortSignal() {
              calls.push(['rpc', name])
              if (name === 'hub_google_link_session_is_live') return { data: options.linkAllowed, error: options.linkError }
              if (name === 'core_v2_stock_google_session') {
                return { data: options.googleLive ?? true, error: options.googleError ?? null }
              }
              if (name === 'core_registry_session_is_live') {
                return { data: options.registryLive ?? true, error: options.registryError ?? null }
              }
              if (name === 'core_v2_stock_owned_workspaces') {
                return { data: options.owned ?? [ownedRow], error: options.ownedError ?? null }
              }
              throw new Error('Unexpected RPC: ' + name)
            },
          }
        },
      }
    },
  }
  const admin = {
    rpc(name) {
      return {
        async abortSignal() {
          calls.push(['adminRpc', name])
          if (name === 'lms_pilot_session') return { data: options.pilot ?? false, error: null }
          if (name === 'lms_pilot_expired') return { data: options.pilotExpired ?? false, error: null }
          throw new Error('Unexpected admin RPC: ' + name)
        },
      }
    },
  }
  const mod = loadStockModule('./hub-read-account.ts', {
    'next/navigation': { redirect: (path) => { throw new Error('REDIRECT:' + path) } },
    '@/lib/supabase/server': { createClient: async () => db },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/core-registry-native': {
      verifyNativeAccount: (u, expected) => {
        if (!u || u.id !== expected || !u.email_confirmed_at || u.is_anonymous) throw new Error('AUTH_REQUIRED')
        return u
      },
    },
    '@/lib/e1-realm': { CORE_E1_ORIGIN: origin },
    '@/lib/stock-managed-sandbox': { managedSandboxEnabled: () => options.managed !== false },
    '@/lib/stock-purchase-policy': { STOCK_PAID_BILLING_RUNTIME_ENABLED: options.paidEnabled !== false },
    '@/lib/superadmin': { isSuperadminEmail: (email) => email === 'operator@example.test' },
    '@/lib/hub-account': {
      getHubAccount: async () => { calls.push(['fallbackAccount']); return { email: 'fallback@example.test', name: '', accessReady: false, workspace: { status: 'empty' } } },
    },
    '@/lib/hub-owned-workspace': {
      readOwnedHubWorkspace: async () => { calls.push(['ownedWorkspace']); return options.workspace ?? { status: 'empty' } },
    },
    '@/lib/stock-self-payment': {
      readStockBillingAccount: async () => { calls.push(['fallbackBilling']); return { status: 'unavailable', workspaces: [] } },
      stockBillingWorkspace: z.object({
        companyId: z.uuid(), companyName: z.string(), reservationId: z.uuid(),
        coreTenantId: z.uuid(), ownerId: z.uuid(), stockTenantId: z.uuid().nullable(),
        accessProtocol: z.enum(['legacy', 'membership']).optional(),
        activation: z.enum(['not_started', 'pending', 'active', 'suspended']),
        hasPaidContract: z.boolean(),
        subscription: z.object({ planId: z.uuid(), status: z.string(), expiresAt: z.string().nullable() }).strict().nullable(),
        invoices: z.array(z.any()),
      }).strict(),
    },
    '@/lib/wz05-hosted': { hostedBasicEnabled: () => false },
    '@/lib/plan-catalog-server': { readCatalogPlans: async () => [{ platform: 'stock', publicTier: 'basic' }] },
    '@/lib/plan-catalog': { approvedOffer: (row) => row },
    '@/lib/lms-pilot-owner': { pilotCard: async () => { calls.push(['fallbackPilot']); return null } },
  }, {
    process: {
      env: {
        NEXT_PUBLIC_SUPABASE_URL: origin,
        HUB_GOOGLE_PUBLIC_ENABLED: 'true',
        BILLING_SANDBOX_UAT_ENABLED: options.uat === false ? 'false' : 'true',
      },
    },
  })
  return { load: (view = 'home') => mod.readHubAccountPageData(view), calls }
}

test('linking requires a stable, live, enrolled Hub session on the home page', async () => {
  const user = { id: subject, email: 'member@example.test', email_confirmed_at: '2026-01-01', is_anonymous: false, identities: [{provider:'email'}] }
  const options = {user, googleLive:false, linkAllowed:true}
  assert.equal((await harness(options).load()).account.googleLinkAllowed,true)
  for (const change of [{linkError:true},{linkAllowed:false},{changeToken:true},{user:undefined}]) {
    assert.equal((await harness({...options,...change}).load()).account.googleLinkAllowed,false)
  }
  assert.equal((await harness(options).load('products')).account.googleLinkAllowed,false)
})

test('home view verifies once, skips legacy workspace summary when v2 workspace exists, and skips pilot RPCs', async () => {
  const h = harness()
  const result = await h.load('home')
  assert.equal(result.account.email, 'customer@example.test')
  assert.equal(result.billing.status, 'ready')
  assert.equal(result.billing.workspaces.length, 1)
  assert.equal(result.lms, null)
  assert.equal(h.calls.filter(c => c[0] === 'getUser').length, 1)
  assert.equal(h.calls.filter(c => c[0] === 'getClaims').length, 1)
  assert.equal(h.calls.filter(c => c[0] === 'rpc' && c[1] === 'core_v2_stock_google_session').length, 1)
  assert.equal(h.calls.filter(c => c[0] === 'rpc' && c[1] === 'core_v2_stock_owned_workspaces').length, 1)
  assert.equal(h.calls.some(c => c[0] === 'ownedWorkspace'), false)
  assert.equal(h.calls.some(c => c[1] === 'core_registry_session_is_live'), false)
  assert.equal(h.calls.some(c => c[0] === 'adminRpc'), false)
})

test('systems view checks LMS pilot status in the same waves without duplicate Auth calls', async () => {
  const active = harness({ pilot: true })
  const resActive = await active.load('systems')
  assert.equal(resActive.lms, 'pilot')
  assert.equal(active.calls.filter(c => c[0] === 'getUser').length, 1)
  assert.equal(active.calls.filter(c => c[1] === 'core_registry_session_is_live').length, 1)

  const expired = harness({ pilot: false, pilotExpired: true })
  const resExpired = await expired.load('systems')
  assert.equal(resExpired.lms, 'expired')
})

test('support view skips billing and LMS RPCs completely', async () => {
  const h = harness()
  const result = await h.load('support')
  assert.equal(result.billing, null)
  assert.equal(result.lms, null)
  assert.equal(h.calls.some(c => c[0] === 'rpc'), false)
  assert.equal(h.calls.some(c => c[0] === 'adminRpc'), false)
})

test('missing token, unconfirmed, anonymous, and legacy owner redirect properly', async () => {
  await assert.rejects(harness({ noToken: true }).load('home'), /REDIRECT:\/hub\/login$/)
  await assert.rejects(harness({ userError: true }).load('home'), /REDIRECT:\/hub\/login$/)
  await assert.rejects(harness({ user: { id: subject, email: 'a@b.test', email_confirmed_at: null, is_anonymous: false } }).load('home'), /REDIRECT:\/hub\/login$/)
  await assert.rejects(harness({ user: { id: subject, email: 'a@b.test', email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: true } }).load('home'), /REDIRECT:\/hub\/login$/)
  await assert.rejects(harness({ legacyTenantId: company }).load('home'), /REDIRECT:\/hub$/)
})

test('revoked google session, token change, operator, and foreign workspace fail closed', async () => {
  const revoked = harness({ googleLive: false })
  assert.equal((await revoked.load('home')).billing.status, 'unavailable')
  assert.equal(revoked.calls.some(c => c[1] === 'core_v2_stock_owned_workspaces'), false)

  assert.equal((await harness({ changeToken: true }).load('systems')).billing.status, 'unavailable')
  assert.equal((await harness({ changeToken: true, pilot: true }).load('systems')).lms, null)

  const op = harness({ operator: true, pilot: true })
  const opRes = await op.load('systems')
  assert.equal(opRes.billing.status, 'unavailable')
  assert.equal(opRes.lms, null)

  const foreign = harness({ owned: [{ ...ownedRow, ownerId: '00000000-0000-4000-8000-000000000199' }] })
  assert.equal((await foreign.load('home')).billing.status, 'unavailable')
})
