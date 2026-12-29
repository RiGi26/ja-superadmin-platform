import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'

function load(path, dependencies = {}) {
  const testModule = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(code, {
    module: testModule,
    exports: testModule.exports,
    require(name) {
      if (name in dependencies) return dependencies[name]
      throw new Error('Unexpected dependency: ' + name)
    },
  })
  return testModule.exports
}

const iconStub = new Proxy({}, { get: () => () => null })
const nav = load('lib/dashboard-nav.ts', { 'lucide-react': iconStub })
const platforms = load('lib/dashboard-platforms.ts')

test('dashboard nav groups cover core superadmin routes without duplicate hrefs', () => {
  const hrefs = nav.DASHBOARD_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href))
  assert.equal(new Set(hrefs).size, hrefs.length)
  assert.ok(hrefs.includes('/dashboard'))
  assert.ok(hrefs.includes('/dashboard/tenants'))
  assert.ok(hrefs.includes('/dashboard/customers/new'))
  assert.ok(hrefs.includes('/dashboard/website-orders'))
  assert.ok(hrefs.includes('/dashboard/subscriptions'))
  assert.ok(hrefs.includes('/dashboard/ops'))
  assert.ok(hrefs.includes('/dashboard/settings'))
  assert.equal(hrefs.includes('/dashboard/tenants/new'), false)
})

test('sidebar and mobile header share the same navigation component', () => {
  const headerSource = readFileSync(new URL('../components/dashboard/Header.tsx', import.meta.url), 'utf8')
  const sidebarSource = readFileSync(new URL('../components/dashboard/Sidebar.tsx', import.meta.url), 'utf8')
  assert.match(headerSource, /DashboardNavLinks/)
  assert.match(sidebarSource, /DASHBOARD_NAV_GROUPS/)
})

test('isNavItemActive and getDashboardPageTitle resolve nested dashboard routes cleanly', () => {
  assert.equal(nav.isNavItemActive('/dashboard', '/dashboard'), true)
  assert.equal(nav.isNavItemActive('/dashboard/tenants', '/dashboard'), false)
  assert.equal(nav.isNavItemActive('/dashboard/tenants/abc', '/dashboard/tenants'), true)
  assert.equal(nav.isNavItemActive('/dashboard/tenants/new', '/dashboard/tenants'), true)
  assert.deepEqual({ ...nav.getDashboardPageTitle('/dashboard/tenants/new') }, {
    title: 'Buat Tenant LMS',
    section: 'Pelanggan & Produk',
  })
  assert.deepEqual({ ...nav.getDashboardPageTitle('/dashboard/tenants/abc') }, {
    title: 'Detail Tenant',
    section: 'Pelanggan & Produk',
  })
  assert.deepEqual({ ...nav.getDashboardPageTitle('/dashboard/settings') }, {
    title: 'Settings',
    section: 'Sistem',
  })
})

test('dashboard platforms are strictly scoped to stock and lms', () => {
  assert.deepEqual([...platforms.ACTIVE_PLATFORM_KEYS], ['stock', 'lms'])
  assert.equal(platforms.isActivePlatform('stock'), true)
  assert.equal(platforms.isActivePlatform('lms'), true)
  for (const legacy of ['clinic', 'pharmacy', 'jastip', 'rental', 'laundry', '']) {
    assert.equal(platforms.isActivePlatform(legacy), false)
  }
  assert.equal(platforms.getPlatformShortLabel('stock'), 'Stock')
  assert.equal(platforms.getPlatformShortLabel('lms'), 'LMS')
})
