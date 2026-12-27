import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import { loadHubUi } from './hub-ui-test-harness.mjs'

const require = createRequire(import.meta.url)
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

const activeWorkspace = {
  companyId: '11111111-1111-4111-8111-111111111111',
  ownerId: '22222222-2222-4222-8222-222222222222',
  companyName: 'Webzoka UAT Pro 151226',
  reservationId: '33333333-3333-4333-8333-333333333333',
  activation: 'active',
  accessProtocol: 'membership',
  hasPaidContract: true,
  subscription: { planId: 'plan-pro', status: 'active', expiresAt: '2027-01-19T00:00:00Z' },
  invoices: [],
}

const baseAccount = {
  email: 'owner@example.test',
  name: 'Owner UAT',
  googleLinked: true,
  accessReady: true,
  workspace: { status: 'unavailable' },
}

test('autoLaunchStock with 1 active workspace renders dedicated Stock loading screen without Hub shell or supabase.co URLs', () => {
  const { AccountHub } = loadHubUi('app/hub/_components/AccountHub.tsx', {
    '../account/actions': { logoutHubAccount() {} },
    '@/lib/stock-membership-protocol': { STOCK_MEMBERSHIP_RUNTIME_ENABLED: true },
    '@/lib/e1-realm': { STOCK_E1_APP_ORIGIN: 'https://business.webzoka.com' },
    '@/lib/hub-navigation': { HUB_PUBLIC_HOST: 'hub.webzoka.com', publicHubHref: (p) => p.replace(/^\/hub/, '') },
  })

  const html = renderToStaticMarkup(
    React.createElement(AccountHub, {
      canonical: true,
      account: baseAccount,
      view: 'systems',
      billing: { status: 'ready', workspaces: [activeWorkspace] },
      lms: 'pilot',
      autoLaunchStock: true,
    }),
  )

  assert.match(html, /Membuka workspace…/)
  assert.match(html, /Webzoka UAT Pro 151226/)
  assert.match(html, /src="\/webzoka-mark\.png"/)
  assert.match(html, /action="https:\/\/business\.webzoka\.com\/api\/auth\/stock-membership\/selection\/start"/)
  assert.match(html, /<noscript>/)
  // Visible JS UI must stay a pure transition notice without Lanjutkan / Ke Hub controls outside <noscript>.
  const visibleHtml = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, '')
  assert.doesNotMatch(visibleHtml, /Lanjutkan|Ke Hub/)
  // Must NOT flash redundant product wording, Hub sidebar, Hub dashboard heading, or LMS panel during direct Stock launch.
  assert.doesNotMatch(html, /Membuka Webzoka Business|Menghubungkan ke|Aplikasi Saya|Tagihan &amp; Langganan|Webzoka LMS/)
  // Must NOT expose any Supabase database URL in direct links or form actions.
  assert.doesNotMatch(html, /supabase\.co/i)
  const interiorCss = readFileSync(new URL('../app/hub/_components/hub-interior.module.css', import.meta.url), 'utf8')
  const loginCss = readFileSync(new URL('../app/hub/login/login.module.css', import.meta.url), 'utf8')
  assert.match(interiorCss, /\.launchScreen\s*\{[^}]*--action:#09090b/)
  assert.match(loginCss, /\.handoffScreen\s*\{[^}]*--input-line:#d4d4d8/)
})

test('autoLaunchStock falls back to normal Hub Aplikasi Saya when workspace is pending or empty', () => {
  const { AccountHub } = loadHubUi('app/hub/_components/AccountHub.tsx', {
    '../account/actions': { logoutHubAccount() {} },
    '@/lib/stock-membership-protocol': { STOCK_MEMBERSHIP_RUNTIME_ENABLED: true },
    '@/lib/e1-realm': { STOCK_E1_APP_ORIGIN: 'https://business.webzoka.com' },
    '@/lib/hub-navigation': { HUB_PUBLIC_HOST: 'hub.webzoka.com', publicHubHref: (p) => p.replace(/^\/hub/, '') },
  })

  const pendingHtml = renderToStaticMarkup(
    React.createElement(AccountHub, {
      canonical: true,
      account: baseAccount,
      view: 'systems',
      billing: { status: 'ready', workspaces: [{ ...activeWorkspace, activation: 'pending' }] },
      autoLaunchStock: true,
    }),
  )
  assert.match(pendingHtml, /Aplikasi Saya/)
  assert.match(pendingHtml, /Menunggu aktivasi/)
  assert.doesNotMatch(pendingHtml, /Membuka Webzoka Business/)

  const emptyHtml = renderToStaticMarkup(
    React.createElement(AccountHub, {
      canonical: true,
      account: baseAccount,
      view: 'systems',
      billing: { status: 'ready', workspaces: [] },
      autoLaunchStock: true,
    }),
  )
  assert.match(emptyHtml, /Aplikasi Saya/)
  assert.doesNotMatch(emptyHtml, /Membuka Webzoka Business/)
})

test('Hub login with provider=google renders clean Google handoff screen without Hub form, and falls back on error', async () => {
  const { GoogleSocialEntry } = loadHubUi('app/hub/login/GoogleSocialEntry.tsx')
  const deps = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/image': { __esModule: true, default: ({ src, alt }) => React.createElement('img', { src, alt }) },
    'next/link': { __esModule: true, default: (props) => React.createElement('a', props) },
    'next/navigation': { redirect: () => { throw new Error('UNEXPECTED_REDIRECT') } },
    'next/headers': { headers: async () => new Headers({ host: 'hub.webzoka.com' }) },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/lib/google-oauth-dev': { GOOGLE_DEV_PATH: '/dev', googleDevConfig: () => null, googleDevLocalHeaders: () => false },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) },
    '@/lib/hub-return-path': { safeHubReturnPath: (v) => v ?? null },
    '@/lib/hub-navigation': { publicHubHref: (p) => p.replace(/^\/hub/, '') },
    '../account/actions': { logoutHubAccount() {} },
    './HubLoginForm': { HubLoginForm: () => React.createElement('form', { 'data-hub-email-form': 'true' }) },
    './GoogleSocialEntry': { GoogleSocialEntry },
    '@/lib/google-social-release': { GOOGLE_SOCIAL_RUNTIME_ENABLED: true },
    './login.module.css': { __esModule: true, default: new Proxy({}, { get: (_, k) => String(k) }) },
  }
  const mod = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL('../app/hub/login/page.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    process: { env: { NODE_ENV: 'production' } },
    Date,
    encodeURIComponent,
    require: (name) => {
      assert.ok(Object.hasOwn(deps, name), 'Unexpected import: ' + name)
      return deps[name]
    },
  })
  const HubLoginPage = mod.exports.default

  const handoffHtml = renderToStaticMarkup(
    await HubLoginPage({
      searchParams: Promise.resolve({ provider: 'google', next: '/hub/account?view=systems&launch=stock' }),
    }),
  )
  assert.match(handoffHtml, /Menghubungkan ke Google…/)
  assert.match(handoffHtml, /src="\/webzoka-mark\.png"/)
  assert.match(handoffHtml, /action="\/api\/auth\/social\/google\/start"/)
  assert.match(handoffHtml, /name="next" value="\/hub\/account\?view=systems&amp;launch=stock"/)
  assert.match(handoffHtml, /<noscript>/)
  const visibleHandoffHtml = handoffHtml.replace(/<noscript>[\s\S]*?<\/noscript>/g, '')
  assert.doesNotMatch(visibleHandoffHtml, /Lanjutkan|Masuk dengan email/)
  assert.doesNotMatch(handoffHtml, /Mengarahkan ke akun Google|Masuk ke Customer Hub|data-hub-email-form|supabase\.co/i)

  const errorHtml = renderToStaticMarkup(
    await HubLoginPage({
      searchParams: Promise.resolve({ provider: 'google', message: 'google_failed', next: '/hub/account?view=systems&launch=stock' }),
    }),
  )
  assert.match(errorHtml, /Masuk ke Customer Hub/)
  assert.match(errorHtml, /Kami belum dapat menghubungkan akun Google Anda/)
  assert.match(errorHtml, /data-hub-email-form/)
})
