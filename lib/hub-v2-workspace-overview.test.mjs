import { loadHubUi } from './hub-ui-test-harness.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { loadStockModule, stockPolicyFixture } from './stock-self-payment-unit-harness.mjs'

test('login retains only the supported account views without additional fields', () => {
  const { safeHubReturnPath } = loadStockModule('./hub-return-path.ts', { '@/lib/stock-purchase-policy': stockPolicyFixture })
  for (const view of ['systems', 'billing', 'support']) {
    const path = '/hub/account?view=' + view
    assert.equal(safeHubReturnPath(path), path)
    for (const invalid of [path + '&view=billing', path + '#fragment', path + '&next=/admin', 'https://example.invalid' + path]) {
      assert.equal(safeHubReturnPath(invalid), null)
    }
  }
  assert.equal(safeHubReturnPath('/hub/account?view=admin'), null)
})

const subject = '00000000-0000-4000-8000-000000000101'
const company = '00000000-0000-4000-8000-000000000102'
const reservation = '00000000-0000-4000-8000-000000000103'

test('canonical owned Stock workspaces render a single business and block ambiguous ownership despite unavailable legacy E1 summary', () => {
  const { AccountHub } = loadHubUi('app/hub/_components/AccountHub.tsx', { '../account/actions': { logoutHubAccount() {} } })
  const account = { email: 'customer@example.test', name: 'Customer', accessReady: false, workspace: { status: 'unavailable' } }
  const owned = number => ({ companyId: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    companyName: `Verified Workspace ${number}`, ownerId: subject, reservationId: reservation,
    coreTenantId: company, stockTenantId: company, activation: 'not_started', hasPaidContract: false,
    subscription: null, invoices: [], accessProtocol: 'membership' })
  const home = (activation, invoices = []) => renderToStaticMarkup(createElement(AccountHub, {
    account, view: 'home', billing: { status: 'ready', workspaces: [{ ...owned(1), activation, invoices }] },
  }))
  const pending = home('pending', [{ status: 'paid' }])
  assert.match(pending, /Lihat aktivasi/)
  assert.match(pending, /tidak perlu membayar lagi/)
  assert.doesNotMatch(pending, /Tagihan belum dibayar|Mulai bekerja/)
  assert.match(home('not_started', [{ status: 'awaiting_payment' }]), /Tagihan belum dibayar/)
  assert.match(home('active'), /Mulai bekerja/)
  const support = renderToStaticMarkup(createElement(AccountHub, { account, view: 'support' }))
  assert.match(support, /customer@example.test/)
  assert.match(support, /view=systems/)
  assert.doesNotMatch(support, /Stock belum aktif|Stock aktif|Data usaha belum dapat dimuat/)
  for (const workspaces of [[owned(1)], [owned(1), owned(2)]]) {
    const billing = { status: 'ready', workspaces }
    const html = renderToStaticMarkup(createElement(AccountHub, { account, billing, view: 'home' }))
    assert.equal(html.includes('Pemilik usaha'), workspaces.length === 1)
    assert.match(html, workspaces.length === 1 ? /Lihat aplikasi/ : /Hubungi bantuan/)
    assert.doesNotMatch(html, /Data usaha belum dapat dimuat|Buat workspace gratis|Buka Webzoka Business|Buka Stock/)
    if (workspaces.length === 1) assert.match(html, /Verified Workspace 1/)
    else assert.match(html, /memeriksa kepemilikan usaha/)
    const systems = renderToStaticMarkup(createElement(AccountHub, { account, billing, view: 'systems' }))
    if (workspaces.length === 1) assert.ok(systems.includes(workspaces[0].companyName))
    else assert.match(systems, /Hubungi bantuan/)
    assert.doesNotMatch(systems, /Pilih usaha|Kelola tim/)
    assert.doesNotMatch(systems, />Buka (Webzoka Business|Stock)</)
  }
  for (const billing of [null, { status: 'unavailable', workspaces: [] }, { status: 'ready', workspaces: [] }]) {
    const html = renderToStaticMarkup(createElement(AccountHub, { account, billing, view: 'home' }))
    assert.match(html, /Data usaha belum dapat dimuat/)
    assert.doesNotMatch(html, /Pemilik usaha|Lihat aplikasi|Tambahkan usaha/)
  }
})
