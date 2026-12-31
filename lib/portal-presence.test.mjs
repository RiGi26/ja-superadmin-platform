import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'
import { z } from 'zod'

const rootDir = new URL('../', import.meta.url)

function loadTs(relativePath, dependencies = {}) {
  const mod = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL(relativePath, rootDir), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    process,
    URL,
    Date,
    Map,
    Array,
    require(name) {
      if (name in dependencies) return dependencies[name]
      throw new Error('Unexpected dependency: ' + name)
    },
  })
  return mod.exports
}

const presence = loadTs('lib/portal-presence-shared.ts', {
  'node:crypto': crypto,
  zod: { z },
})

test('resolvePresenceEndpoint allows only official HTTPS portal origins in production', () => {
  assert.equal(
    presence.resolvePresenceEndpoint('business', { NODE_ENV: 'production' }),
    'https://business.webzoka.com/api/internal/presence',
  )
  assert.equal(
    presence.resolvePresenceEndpoint('learn', { NODE_ENV: 'production' }),
    'https://learn.webzoka.com/api/internal/presence',
  )
  assert.equal(
    presence.resolvePresenceEndpoint('business', { NODE_ENV: 'production', STOCK_URL: 'https://evil.example' }),
    null,
  )
  assert.equal(
    presence.resolvePresenceEndpoint('learn', { NODE_ENV: 'production', LMS_URL: 'http://127.0.0.1:3000' }),
    null,
  )
  assert.equal(
    presence.resolvePresenceEndpoint('business', { NODE_ENV: 'test', STOCK_URL: 'http://127.0.0.1:3000' }),
    'http://127.0.0.1:3000/api/internal/presence',
  )
})

test('mergePortalPresence joins Business and Learn by authoritative reservation_id -> company_id', () => {
  const merged = presence.mergePortalPresence({
    windowMinutes: 5,
    checkedAt: '2026-12-31T00:00:00.000Z',
    businessStatus: { ok: true, checkedAt: '2026-12-31T00:00:00.000Z', latencyMs: 120, error: null, code: 'ok' },
    learnStatus: { ok: true, checkedAt: '2026-12-31T00:00:00.000Z', latencyMs: 95, error: null, code: 'ok' },
    businessItems: [
      {
        company_id: 'c1',
        stock_tenant_id: 's1',
        active_leases: 2,
        active_users: 2,
        online_now: true,
        last_lease_at: '2026-12-30T23:59:00.000Z',
        last_audit_at: null,
        last_seen_at: '2026-12-30T23:59:00.000Z',
      },
    ],
    learnItems: [
      {
        tenant_id: 'l1',
        tenant_name: 'Learn Alpha',
        reservation_id: 'r1',
        active_links: 1,
        active_users: 0,
        recent_events: 1,
        online_now: true,
        last_seen_at: '2026-12-30T23:59:30.000Z',
        last_link_at: '2026-12-30T23:59:30.000Z',
        last_session_at: null,
        last_activity_at: null,
      },
      {
        tenant_id: 'l2',
        tenant_name: 'Standalone Idle',
        reservation_id: null,
        active_links: 0,
        active_users: 0,
        recent_events: 0,
        online_now: false,
        last_seen_at: '2026-12-29T10:00:00.000Z',
        last_link_at: null,
        last_session_at: null,
        last_activity_at: '2026-12-29T10:00:00.000Z',
      },
    ],
    lmsMap: [{ reservation_id: 'r1', company_id: 'c1', company_name: 'Webzoka UAT Pro', lifecycle_status: 'reserved' }],
    companyNames: { c1: 'Webzoka UAT Pro' },
  })

  assert.equal(merged.items.length, 2)
  assert.equal(merged.items[0].companyId, 'c1')
  assert.equal(merged.items[0].onlineAny, true)
  assert.equal(merged.items[0].business.activeUsers, 2)
  assert.equal(merged.items[0].learn.activeLinks, 1)
  assert.equal(merged.summary.businessOnlineCompanies, 1)
  assert.equal(merged.summary.learnOnlineTenants, 1)
  assert.equal(merged.summary.totalOnlineCompanies, 1)
})

test('formatRelativeActivity formats Indonesian relative labels accurately', () => {
  const now = Date.parse('2026-12-31T00:10:00.000Z')
  assert.equal(presence.formatRelativeActivity(null, now), 'Belum tercatat')
  assert.equal(presence.formatRelativeActivity('2026-12-31T00:09:40.000Z', now), 'Baru saja')
  assert.equal(presence.formatRelativeActivity('2026-12-31T00:05:00.000Z', now), '5 mnt lalu')
  assert.equal(presence.formatRelativeActivity('2026-12-30T22:10:00.000Z', now), '2 jam lalu')
  assert.equal(presence.formatRelativeActivity('2026-12-28T00:10:00.000Z', now), '3 hari lalu')
})

test('resolvePortalPresenceSecret prefers portal-specific secret with fallback', () => {
  assert.equal(
    presence.resolvePortalPresenceSecret('business', {
      STOCK_BILLING_SYNC_SECRET: 'biz-secret',
      BILLING_SYNC_SECRET: 'shared-secret',
    }),
    'biz-secret',
  )
  assert.equal(
    presence.resolvePortalPresenceSecret('business', {
      BILLING_SYNC_SECRET: 'shared-secret',
    }),
    'shared-secret',
  )
  assert.equal(
    presence.resolvePortalPresenceSecret('learn', {
      LMS_BILLING_SYNC_SECRET: 'lms-secret',
      BILLING_SYNC_SECRET: 'shared-secret',
    }),
    'lms-secret',
  )
  assert.equal(
    presence.resolvePortalPresenceSecret('learn', {
      BILLING_SYNC_SECRET: 'shared-secret',
    }),
    'shared-secret',
  )
})

test('mergePortalPresence filters unmapped ephemeral Demo Learn tenants but keeps mapped ones', () => {
  const merged = presence.mergePortalPresence({
    windowMinutes: 5,
    checkedAt: '2026-12-31T00:00:00.000Z',
    businessStatus: { ok: true, checkedAt: '2026-12-31T00:00:00.000Z', latencyMs: 100, error: null, code: 'ok' },
    learnStatus: { ok: true, checkedAt: '2026-12-31T00:00:00.000Z', latencyMs: 100, error: null, code: 'ok' },
    businessItems: [],
    learnItems: [
      {
        tenant_id: 'demo-1',
        tenant_name: 'Demo Admin Learn',
        reservation_id: null,
        active_links: 0,
        active_users: 1,
        recent_events: 0,
        online_now: true,
        last_seen_at: '2026-12-30T23:59:00.000Z',
        last_link_at: null,
        last_session_at: '2026-12-30T23:59:00.000Z',
        last_activity_at: null,
      },
      {
        tenant_id: 'real-mapped-demo-name',
        tenant_name: 'Demo Bakery',
        reservation_id: 'r-real',
        active_links: 0,
        active_users: 0,
        recent_events: 0,
        online_now: false,
        last_seen_at: '2026-12-30T10:00:00.000Z',
        last_link_at: null,
        last_session_at: null,
        last_activity_at: '2026-12-30T10:00:00.000Z',
      },
    ],
    lmsMap: [{ reservation_id: 'r-real', company_id: 'c-real', company_name: 'Demo Bakery', lifecycle_status: 'reserved' }],
    companyNames: { 'c-real': 'Demo Bakery' },
  })
  assert.equal(merged.items.length, 1)
  assert.equal(merged.items[0].companyId, 'c-real')
  assert.equal(merged.summary.learnOnlineTenants, 0)
  assert.equal(merged.summary.learnOnlineUsers, 0)
})

test('GET /api/admin/ops/presence enforces requireSuperadminApi and no-store', () => {
  const src = readFileSync(new URL('app/api/admin/ops/presence/route.ts', rootDir), 'utf8')
  assert.match(src, /requireSuperadminApi/)
  assert.match(src, /Cache-Control': 'no-store'/)
})
