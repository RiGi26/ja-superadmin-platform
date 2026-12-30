import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'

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
    require(name) {
      if (name in dependencies) return dependencies[name]
      throw new Error('Unexpected dependency: ' + name)
    },
  })
  return testModule.exports
}

function listFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) listFiles(full, out)
    else out.push(full)
  }
  return out
}

const superadmin = loadTs('lib/superadmin.ts')

test('isSuperadminEmail parses comma-separated allowlist case-insensitively', () => {
  const env = {
    SUPERADMIN_EMAIL: ' Owner@Webzoka.com ',
    SUPERADMIN_EMAILS: 'ops@webzoka.com, ,admin@webzoka.com',
  }
  assert.deepEqual([...superadmin.parseSuperadminEmails(env)], [
    'owner@webzoka.com',
    'ops@webzoka.com',
    'admin@webzoka.com',
  ])
  assert.equal(superadmin.isSuperadminEmail('OWNER@webzoka.com', env), true)
  assert.equal(superadmin.isSuperadminEmail('ops@webzoka.com', env), true)
  assert.equal(superadmin.isSuperadminEmail('customer@example.com', env), false)
  assert.equal(superadmin.isSuperadminEmail('', env), false)
  assert.equal(superadmin.isSuperadminEmail(null, env), false)
})

test('classifySuperadminPath isolates retired Hub, billing, cron, and Website Orders paths', () => {
  for (const retiredPath of [
    '/hub',
    '/hub/login',
    '/hub/store',
    '/hub/account',
    '/oauth/consent',
    '/billing/selesai',
    '/api/billing/callback/duitku',
    '/api/billing/checkout',
    '/api/billing/checkout-self',
    '/api/billing/confirm',
    '/api/tenants/provision',
    '/api/cron/subscription-lifecycle',
    '/api/public/plans',
    '/api/auth/google/start',
    '/api/auth/e1/stock/quarantine',
    '/auth/callback',
    '/dashboard/website-orders',
    '/dashboard/customers/new',
    '/dashboard/tenants/new',
    '/dashboard/leads',
  ]) {
    assert.equal(
      superadmin.classifySuperadminPath(retiredPath),
      'retired',
      `Expected retired for ${retiredPath}`,
    )
  }

  for (const publicPath of ['/login', '/unauthorized', '/api/health', '/api/auth/superadmin', '/_next/static/a.js']) {
    assert.equal(superadmin.classifySuperadminPath(publicPath), 'public', `Expected public for ${publicPath}`)
  }

  for (const apiPath of ['/api/admin/tenants/123/sync', '/api/admin/ops']) {
    assert.equal(superadmin.classifySuperadminPath(apiPath), 'api_admin', `Expected api_admin for ${apiPath}`)
  }

  for (const protectedPath of ['/', '/dashboard', '/dashboard/tenants', '/dashboard/settings']) {
    assert.equal(
      superadmin.classifySuperadminPath(protectedPath),
      'protected',
      `Expected protected for ${protectedPath}`,
    )
  }
})

test('retired Hub, billing, cron, legacy sync, and Website Orders files are absent', () => {
  for (const removed of [
    'app/hub',
    'app/oauth',
    'app/billing',
    'app/api/billing',
    'app/api/cron',
    'app/api/public',
    'app/api/tenants',
    'app/dashboard/website-orders',
    'app/dashboard/customers',
    'app/dashboard/tenants/new',
    'app/dashboard/leads',
    'lib/supabase/websitebuilder.ts',
    'lib/payments',
    'lib/billing.ts',
    'lib/clinic-sync.ts',
    'lib/pharmacy-sync.ts',
    'lib/laundry-sync.ts',
    'lib/rental-sync.ts',
  ]) {
    assert.equal(existsSync(new URL(removed, rootDir)), false, `Retired path still exists: ${removed}`)
  }
})

test('defense-in-depth: layout, every dashboard page, and every admin API enforce server superadmin auth', () => {
  const layoutSource = readFileSync(new URL('app/dashboard/layout.tsx', rootDir), 'utf8')
  assert.match(layoutSource, /requireSuperadminPage/)

  const dashboardFiles = listFiles(fileURLToPath(new URL('app/dashboard', rootDir)))
    .filter((f) => f.endsWith('page.tsx'))
  assert.ok(dashboardFiles.length >= 6, 'Expected at least 6 dashboard pages')
  for (const file of dashboardFiles) {
    const src = readFileSync(file, 'utf8')
    assert.match(src, /requireSuperadminPage/, `Missing requireSuperadminPage in ${file}`)
  }

  const adminApiFiles = listFiles(fileURLToPath(new URL('app/api/admin', rootDir)))
    .filter((f) => f.endsWith('route.ts'))
  assert.ok(adminApiFiles.length >= 1, 'Expected at least 1 admin API route')
  for (const file of adminApiFiles) {
    const src = readFileSync(file, 'utf8')
    assert.match(src, /requireSuperadminApi/, `Missing requireSuperadminApi in ${file}`)
  }
})

test('proxy.ts enforces retired 404, non-anonymous claims, and no Hub domain rewrites', () => {
  const proxySource = readFileSync(new URL('proxy.ts', rootDir), 'utf8')
  assert.match(proxySource, /classifySuperadminPath/)
  assert.match(proxySource, /status:\s*404/)
  assert.match(proxySource, /is_anonymous/)
  assert.equal(proxySource.includes('www.webzoka.com'), false)
  assert.equal(proxySource.includes('/hub/store'), false)
  assert.equal(proxySource.includes('/api/billing/callback/duitku'), false)
})

test('vercel.json has no retired cron schedules', () => {
  const vercelConfig = JSON.parse(readFileSync(new URL('vercel.json', rootDir), 'utf8'))
  assert.equal(vercelConfig.crons, undefined)
})
