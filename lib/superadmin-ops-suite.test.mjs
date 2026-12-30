import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'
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
    fetch: async () => { throw new Error('network disabled in unit test') },
    AbortSignal,
    require(name) {
      if (name in dependencies) return dependencies[name]
      throw new Error('Unexpected dependency: ' + name)
    },
  })
  return testModule.exports
}

const superadmin = loadTs('lib/superadmin.ts')
const auditCsv = loadTs('lib/audit-csv.ts')
const hubBridge = loadTs('lib/superadmin-hub-bridge.ts', {
  'node:crypto': crypto,
  zod: { z },
})

test('sanitizeNextPath blocks open redirects and permits safe /dashboard paths', () => {
  assert.equal(superadmin.sanitizeNextPath('/dashboard'), '/dashboard')
  assert.equal(superadmin.sanitizeNextPath('/dashboard/ops'), '/dashboard/ops')
  assert.equal(superadmin.sanitizeNextPath('/dashboard/audit?q=abc'), '/dashboard/audit?q=abc')
  assert.equal(superadmin.sanitizeNextPath('https://evil.example/dashboard'), '/dashboard')
  assert.equal(superadmin.sanitizeNextPath('//evil.example/dashboard'), '/dashboard')
  assert.equal(superadmin.sanitizeNextPath('/dashboard\\evil'), '/dashboard')
  assert.equal(superadmin.sanitizeNextPath('/login'), '/dashboard')
  assert.equal(superadmin.sanitizeNextPath('/dashboardevil'), '/dashboard')
  assert.equal(superadmin.sanitizeNextPath(null), '/dashboard')
})

test('classifySuperadminPath handles /mfa, /api/auth/superadmin/event, and new ops APIs', () => {
  assert.equal(superadmin.classifySuperadminPath('/mfa'), 'protected')
  assert.equal(superadmin.classifySuperadminPath('/api/auth/superadmin/event'), 'public')
  assert.equal(superadmin.classifySuperadminPath('/api/admin/ops/health'), 'api_admin')
  assert.equal(superadmin.classifySuperadminPath('/api/admin/ops/retry-stock-activation'), 'api_admin')
  assert.equal(superadmin.classifySuperadminPath('/api/admin/audit/export'), 'api_admin')
  assert.equal(superadmin.classifySuperadminPath('/api/admin/operators'), 'api_admin')
})

test('sanitizeCsvCell and buildAuditCsv neutralize spreadsheet formula injection', () => {
  assert.equal(auditCsv.sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`)
  assert.equal(auditCsv.sanitizeCsvCell('+1+2'), `"'+1+2"`)
  assert.equal(auditCsv.sanitizeCsvCell('-5'), `"'-5"`)
  assert.equal(auditCsv.sanitizeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`)
  assert.equal(auditCsv.sanitizeCsvCell('normal text'), `"normal text"`)
  assert.equal(auditCsv.sanitizeCsvCell({ key: 'val' }), `"{""key"":""val""}"`)

  const csv = auditCsv.buildAuditCsv([
    {
      id: 'id-1',
      created_at: '2026-12-30T10:00:00Z',
      actor_subject: 'sub-1',
      actor_role: 'superadmin',
      action: 'retry_stock_activation',
      target_type: 'invoice',
      target_id: 'inv-1',
      outcome: 'ok',
      reason: '=HYPERLINK("http://evil")',
      metadata: { delivery_status: 'active' },
    },
  ])
  assert.match(csv, /^id,created_at,actor_subject/)
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`))
})

test('Hub ops bridge helpers enforce strict URL allowlist, secret length, and order ref format', () => {
  assert.equal(hubBridge.normalizeDuitkuStockOrderRef('WZ08-SUB-2612-ABCDEF01-MON'), 'WZ08-SUB-2612-ABCDEF01-MON')
  assert.equal(hubBridge.normalizeDuitkuStockOrderRef('DK-wz08-sub-2612-abcdef01-mon'), 'WZ08-SUB-2612-ABCDEF01-MON')
  assert.equal(hubBridge.normalizeDuitkuStockOrderRef('DK-LMS-1234'), null)
  assert.equal(hubBridge.normalizeDuitkuStockOrderRef('../../etc/passwd'), null)

  assert.equal(
    hubBridge.resolveHubOpsEndpoint({ NODE_ENV: 'production' }),
    'https://hub.webzoka.com/api/internal/ops',
  )
  assert.equal(
    hubBridge.resolveHubOpsEndpoint({ NODE_ENV: 'production', HUB_OPS_URL: 'https://evil.example' }),
    null,
  )
  assert.equal(
    hubBridge.resolveHubOpsEndpoint({ NODE_ENV: 'production', HUB_OPS_URL: 'http://127.0.0.1:3000' }),
    null,
  )
  assert.equal(
    hubBridge.resolveHubOpsEndpoint({ NODE_ENV: 'test', HUB_OPS_URL: 'http://127.0.0.1:3000' }),
    'http://127.0.0.1:3000/api/internal/ops',
  )

  assert.equal(
    hubBridge.isHubOpsBridgeConfigured({ NODE_ENV: 'production', SUPERADMIN_OPS_SECRET: 'short' }),
    false,
  )
  assert.equal(
    hubBridge.isHubOpsBridgeConfigured({ NODE_ENV: 'production', SUPERADMIN_OPS_SECRET: 'x'.repeat(32) }),
    true,
  )

  const sig = hubBridge.signHubOpsRequest('x'.repeat(32), '1767096000000', 'a'.repeat(32), '{"a":1}')
  assert.match(sig, /^[a-f0-9]{64}$/)
})

test('all mutating ops and operator API routes enforce requireMfa: true and requireWriteRole: true', () => {
  for (const route of [
    'app/api/admin/ops/retry-stock-activation/route.ts',
    'app/api/admin/ops/reconcile-invoice/route.ts',
    'app/api/admin/ops/retry-authority-event/route.ts',
    'app/api/admin/operators/route.ts',
    'app/api/admin/operators/lookup/route.ts',
    'app/api/admin/operators/[subject]/route.ts',
  ]) {
    const src = readFileSync(new URL(route, rootDir), 'utf8')
    assert.match(src, /requireMfa:\s*true/, `Missing requireMfa: true in ${route}`)
    assert.match(src, /requireWriteRole:\s*true/, `Missing requireWriteRole: true in ${route}`)
  }

  // /mfa must allow AAL1 so operators can enroll/verify without lockout
  const mfaPage = readFileSync(new URL('app/mfa/page.tsx', rootDir), 'utf8')
  assert.match(mfaPage, /requireMfa:\s*false/)

  // OTP inputs must use text + inputMode="numeric" per workspace standard
  const mfaClient = readFileSync(new URL('components/auth/MfaFlowClient.tsx', rootDir), 'utf8')
  assert.match(mfaClient, /inputMode="numeric"/)
  assert.match(mfaClient, /pattern="\[0-9\]\*"/)
  assert.equal(mfaClient.includes('type="number"'), false)
})

test('ecosystem health probe uses a hardcoded HTTPS allowlist with redirect: manual', () => {
  const src = readFileSync(new URL('lib/ecosystem-health.ts', rootDir), 'utf8')
  assert.match(src, /redirect:\s*'manual'/)
  assert.match(src, /https:\/\/hub\.webzoka\.com\/api\/health/)
  assert.match(src, /https:\/\/business\.webzoka\.com\/api\/health/)
  assert.match(src, /https:\/\/learn\.webzoka\.com\/api\/health/)
  assert.match(src, /https:\/\/superadmin\.webzoka\.com\/api\/health/)
})

test('20261230235000_superadmin_ops_suite.sql enforces strict grants, anti-lockout, and additive safety', () => {
  const sql = readFileSync(
    new URL('supabase/migrations/core_e1/20261230235000_superadmin_ops_suite.sql', rootDir),
    'utf8',
  )
  assert.match(sql, /SET search_path = ''/)
  assert.match(sql, /LOCK TABLE superadmin_ops_private\.operators IN EXCLUSIVE MODE/)
  assert.match(sql, /SA_E1_LAST_SUPERADMIN/)
  assert.match(sql, /SA_E1_FORBIDDEN/)
  assert.match(sql, /strpos\(lower\(/)
  assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/)
  assert.match(sql, /GRANT EXECUTE ON FUNCTION %s TO service_role/)
  assert.match(sql, /lms_sandbox/)

  for (const fn of [
    'public.sa_e1_list_subscriptions',
    'public.sa_e1_list_invoices_v2',
    'public.sa_e1_list_audit_logs_v2',
    'public.sa_e1_company_authority_outbox',
    'public.sa_e1_global_lookup',
    'public.sa_e1_list_operators_v2',
    'public.sa_e1_find_auth_user_by_email',
    'public.sa_e1_upsert_operator',
    'public.sa_e1_set_operator_active',
  ]) {
    assert.ok(sql.includes(fn), `Expected RPC ${fn} in ops suite migration`)
  }
})
