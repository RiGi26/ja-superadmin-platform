import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'
import { z } from 'zod'

const rootDir = new URL('../', import.meta.url)

function loadTs(relativePath, dependencies = {}) {
  const testModule = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL(relativePath, rootDir), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(code, {
    module: testModule,
    exports: testModule.exports,
    process,
    URL,
    require(name) {
      if (name in dependencies) return dependencies[name]
      throw new Error('Unexpected dependency: ' + name)
    },
  })
  return testModule.exports
}

const schemas = loadTs('lib/superadmin-e1-schemas.ts', { zod: { z } })

test('resolveSuperadminDataSource auto-detects Core E1 host and respects explicit override', () => {
  assert.equal(
    schemas.resolveSuperadminDataSource({
      NEXT_PUBLIC_SUPABASE_URL: 'https://mcvekinhgcqygfddyifs.supabase.co',
    }),
    'core_e1',
  )
  assert.equal(
    schemas.resolveSuperadminDataSource({
      NEXT_PUBLIC_SUPABASE_URL: 'https://hxhusfkrlafxdnyasmsu.supabase.co',
    }),
    'legacy',
  )
  assert.equal(
    schemas.resolveSuperadminDataSource({
      NEXT_PUBLIC_SUPABASE_URL: 'https://hxhusfkrlafxdnyasmsu.supabase.co',
      SUPERADMIN_DATA_SOURCE: 'core_e1',
    }),
    'core_e1',
  )
  assert.equal(
    schemas.resolveSuperadminDataSource({
      NEXT_PUBLIC_SUPABASE_URL: 'https://mcvekinhgcqygfddyifs.supabase.co',
      SUPERADMIN_DATA_SOURCE: 'legacy',
    }),
    'legacy',
  )
})

test('Core E1 migration enforces private schema RLS, FORCE RLS, immutable audit, and service_role-only grants', () => {
  const sql = readFileSync(
    new URL('supabase/migrations/core_e1/20261230160000_superadmin_ops_read_plane.sql', rootDir),
    'utf8',
  )
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS superadmin_ops_private/)
  assert.match(sql, /ALTER TABLE superadmin_ops_private\.operators ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /ALTER TABLE superadmin_ops_private\.operators FORCE ROW LEVEL SECURITY/)
  assert.match(sql, /ALTER TABLE superadmin_ops_private\.audit_logs ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /ALTER TABLE superadmin_ops_private\.audit_logs FORCE ROW LEVEL SECURITY/)
  assert.match(sql, /BEFORE UPDATE OR DELETE OR TRUNCATE/)
  assert.match(sql, /SA_E1_AUDIT_IMMUTABLE/)
  assert.match(sql, /SET search_path = ''/)
  assert.match(sql, /GRANT EXECUTE ON FUNCTION %s TO service_role/)
  assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/)
  assert.match(sql, /lms_sandbox/)

  for (const fn of [
    'public.sa_e1_verify_operator',
    'public.sa_e1_dashboard_overview',
    'public.sa_e1_list_companies',
    'public.sa_e1_company_detail',
    'public.sa_e1_list_invoices',
    'public.sa_e1_ops_monitor',
    'public.sa_e1_list_audit_logs',
    'public.sa_e1_system_posture',
    'public.sa_e1_record_audit',
  ]) {
    assert.ok(sql.includes(fn), `Expected RPC ${fn} in Core E1 migration`)
  }
})

test('Core E1 Zod schemas accept well-formed RPC payloads and reject malformed ones', () => {
  const overview = schemas.CoreE1OverviewSchema.safeParse({
    companies: { total: 2, active: 2, inactive: 0, retired: 0, new_this_month: 1 },
    business: {
      total_accounts: 2,
      active_subscriptions: 2,
      trial_subscriptions: 0,
      expiring_7d: 1,
      scheduled_downgrade: 1,
      delivery_pending: 0,
    },
    learn_pilot: { paid_pilots: 1, pending_pilots: 0, active_reservations: 1 },
    invoices: { pending_count: 0, paid_30d_count: 2, paid_30d_amount: 508000, failed_30d_count: 0 },
    expiring_soon: [],
    pending_invoices: [],
    pending_deliveries: [],
    recent_audit: [],
  })
  assert.equal(overview.success, true)

  const badOverview = schemas.CoreE1OverviewSchema.safeParse({ companies: { total: -1 } })
  assert.equal(badOverview.success, false)
})
