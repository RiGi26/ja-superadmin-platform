// Server-rendered form contracts only; hosted navigation and pending UI need browser acceptance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(file, dependencies, env = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const sandboxModule = { exports: {} }
  vm.runInNewContext(compiled, { module: sandboxModule, exports: sandboxModule.exports, process: { env }, require(name) {
    assert.ok(Object.hasOwn(dependencies, name), 'Unexpected UI import: ' + name)
    return dependencies[name]
  } })
  return sandboxModule.exports
}

function entry() {
  return load('../app/hub/login/GoogleSocialEntry.tsx', {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    './login.module.css': { __esModule: true, default: {} },
  }).GoogleSocialEntry
}

test('unreviewed release exposes no Google form on login or signup', () => {
  const release = load('./google-social-release.ts', { 'server-only': {} })
  assert.equal(release.GOOGLE_SOCIAL_RUNTIME_ENABLED, false)
  const Entry = entry()
  for (const signup of [false, true]) {
    assert.equal(renderToStaticMarkup(React.createElement(Entry, { signup, enabled: release.GOOGLE_SOCIAL_RUNTIME_ENABLED })), '')
  }
})

test('Google login uses a separate native POST and preserves consent continuation', () => {
  const Entry = entry()
  const next = '/oauth/consent?authorization_id=synthetic-authorization'
  const html = renderToStaticMarkup(React.createElement(Entry, { next, enabled: true }))
  const form = html.match(/<form\b[^>]*>/)?.[0] ?? ''
  assert.match(form, /method="post"/)
  assert.match(form, /action="\/api\/auth\/social\/google\/start"/)
  assert.match(html, /name="next" value="\/oauth\/consent\?authorization_id=synthetic-authorization"/)
  assert.doesNotMatch(html, /google-login-notice|aria-describedby=/)
  assert.match(html, /Masuk dengan Google/)
  assert.doesNotMatch(html, /Jika Anda belum punya akun Webzoka/)
  assert.match(html, /<svg [^>]*aria-hidden="true"/)
  assert.doesNotMatch(html, /type="password"|provider_token|provider_refresh_token/)
})

test('Google signup returns to account and declares account creation separately from product access', () => {
  const Entry = entry()
  const html = renderToStaticMarkup(React.createElement(Entry, { signup: true, enabled: true }))
  assert.match(html, /name="next" value="\/hub\/account"/)
  assert.match(html, /Daftar dengan Google/)
  assert.match(html, /aria-describedby="google-signup-notice"/)
  assert.match(html, /Akses aplikasi mengikuti izin akun Anda/)
  assert.match(html, /Atau daftar dengan email/)
})

test('the server alone enables Google public entry using its explicit release setting', () => {
  const dependencies = { 'server-only': {} }
  for (const value of ['false', '1', '']) {
    assert.equal(load('./google-social-release.ts', dependencies, { HUB_GOOGLE_PUBLIC_ENABLED: value }).GOOGLE_SOCIAL_RUNTIME_ENABLED, false)
  }
  assert.equal(load('./google-social-release.ts', dependencies, { HUB_GOOGLE_PUBLIC_ENABLED: 'true' }).GOOGLE_SOCIAL_RUNTIME_ENABLED, true)
})
