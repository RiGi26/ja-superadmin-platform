import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadHubUi } from './hub-ui-test-harness.mjs'
import { loadStockModule, stockCatalogFixture, stockPolicyFixture } from './stock-self-payment-unit-harness.mjs'

const offers = stockCatalogFixture.APPROVED_OFFERS.filter(row => row.platform === 'stock')
const plans = Array.from(offers, row => ({ id: row.id, tierDisplayName: row.name, priceMonthly: row.price, publicTier: row.publicTier, features: Array.from(row.features) }))
const id = n => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const own = { companyId: id(1), companyName: 'Usaha Contoh Nusantara', coreTenantId: id(2), reservationId: id(3), stockTenantId: id(4), ownerId: id(5), activation: 'not_started', hasPaidContract: false, subscription: null, invoices: [] }
const actions = { createCheckoutStockWorkspace() {}, prepareStockWorkspace() {}, prepareStockMembership() {}, submitStockPayment() {}, refreshStockInvoiceAction() {} }
const nativeTarget = { ACTIVE_STOCK_ORIGIN: 'https://webzoka-stock-platform.vercel.app' }
const { StockCheckoutView } = loadHubUi('app/hub/checkout/stock/StockCheckoutView.tsx', {
  './actions': actions, '@/lib/stock-active-protocol': nativeTarget,
})
const { StockStoreFront } = loadHubUi('app/hub/_components/StockStoreFront.tsx')
const { StockBillingPanel } = loadHubUi('app/hub/_components/StockBillingPanel.tsx')
const render = (View, props) => renderToStaticMarkup(createElement(View, props))
const checkoutProps = { plan: plans[0], salesEnabled: true, accessReady: true, workspaces: [own], selected: own, result: null }

// Hosted UAT reproduced stale account content across the canonical redirect;
// full requests rendered billing correctly. This contract is not browser UAT.
const clientNavigationMock = { __esModule: true, default: props => createElement('a', { ...props, 'data-client-navigation': 'true' }) }
function accountSectionAnchors(html) {
  return Array.from(html.matchAll(/<a\b[^>]*href="\/hub\/account\?view=(?:systems|billing|support|products)"[^>]*>/g), match => match[0])
}

test('native account section links request fresh pages across canonical routing', () => {
  const { AccountHub } = loadHubUi('app/hub/_components/AccountHub.tsx', {
    '@/lib/google-social': { canLinkGoogle: () => false },
    'next/link': clientNavigationMock, '../account/actions': { logoutHubAccount() {} },
  })
  const html = render(AccountHub, { view: 'home', account: {
    name: 'Verified Owner', email: 'owner@example.test', accessReady: true,
    workspace: { status: 'ready', companyId: own.companyId, companyName: own.companyName, role: 'owner', stockStatus: 'quarantined' },
  }, billing: { status: 'ready', workspaces: [own] } })
  const links = accountSectionAnchors(html)
  for (const view of ['systems', 'billing', 'support']) assert.ok(links.some(link => link.includes(`view=${view}`)))
  assert.ok(links.length >= 9, 'covers sidebar, mobile drawer, workspace controls and quick links')
  assert.ok(links.every(link => !link.includes('data-client-navigation')), 'account sections must not reuse a stale client route')
})

test('checkout and paid-pending billing links request fresh authorized account views', () => {
  const { StockCheckoutView: Checkout } = loadHubUi('app/hub/checkout/stock/StockCheckoutView.tsx', {
    'next/link': clientNavigationMock, './actions': actions,
    '@/lib/stock-active-protocol': nativeTarget,
  })
  for (const activation of ['not_started', 'pending', 'active']) {
    const html = render(Checkout, { ...checkoutProps, selected: { ...own, activation } })
    const links = accountSectionAnchors(html)
    assert.equal(links.length, activation === 'not_started' ? 1 : 2)
    assert.ok(links.every(link => !link.includes('data-client-navigation')), activation)
    if (activation !== 'not_started') assert.doesNotMatch(html, /Lanjutkan ke pembayaran/)
  }
})
test('Store uses the supplied approved two-plan catalog; closed offers never expose a purchase target', () => {
  for (const salesEnabled of [false, true]) {
    const html = render(StockStoreFront, { quote: { salesEnabled, plans } })
    assert.match(html, /149\.000/); assert.match(html, /359\.000/)
    assert.doesNotMatch(html, /199\.000|399\.000|899\.000|onboarding\/stock\?tier=/)
    assert.equal(html.includes('/hub/checkout/stock?plan='), salesEnabled)
    for (const plan of plans) {
      assert.equal(html.includes('/hub/checkout/stock?plan=' + plan.id), salesEnabled)
      assert.equal(html.includes('id="stock-purchase-' + plan.id + '">Langganan mandiri belum dibuka.</p>'), !salesEnabled)
    }
    for (const name of ['Basic', 'Pro']) assert.ok(html.includes(`Konsultasi paket ${name}`))
    assert.match(html, /Uji coba 14 hari terpisah/)
  }
  const missing = render(StockStoreFront, { quote: null })
  assert.doesNotMatch(missing, /149\.000|359\.000|\/checkout\/stock/)
  assert.doesNotMatch(missing, /<button\b[^>]*>Pilih (Basic|Pro)/)
})
test('checkout requires explicit workspace selection, prepared resources and available sales', () => {
  const payable = render(StockCheckoutView, checkoutProps)
  assert.match(payable, /Lanjutkan ke pembayaran/); assert.match(payable, /name="company" value="70000000/)
  const choice = render(StockCheckoutView, { ...checkoutProps, workspaces: [own, { ...own, companyId: id(8), companyName: 'Usaha Kedua' }], selected: null })
  assert.match(choice, /Hubungi bantuan/); assert.doesNotMatch(choice, /Pilih usaha|<select/); assert.doesNotMatch(choice, /Lanjutkan ke pembayaran/)
  const closed = render(StockCheckoutView, { ...checkoutProps, salesEnabled: false })
  assert.match(closed, /disabled=""/); assert.match(closed, /belum dibuka/)
  const unprepared = render(StockCheckoutView, { ...checkoutProps, selected: { ...own, stockTenantId: null } })
  assert.match(unprepared, /Lanjutkan ke Webzoka Business/); assert.doesNotMatch(unprepared, /Lanjutkan ke pembayaran/)
})
test('retained trial offers only Basic workspace preparation while self-service sales stay closed', () => {
  const html = render(StockStoreFront, { quote: { salesEnabled: false, preparationPlanId: plans[0].id, plans } })
  assert.match(html, new RegExp('href="/hub/checkout/stock\\?plan=' + plans[0].id + '">Siapkan usaha Basic'))
  assert.ok(!html.includes('/hub/checkout/stock?plan=' + plans[1].id))
  assert.match(html, /Konsultasi paket Pro/)
  assert.match(html, /Langganan mandiri belum dibuka/)
  assert.match(html, /Pembelian mandiri paket baru belum dibuka/)
})

test('a retained Pro slot renders only the Pro workspace preparation link', () => {
  const html = render(StockStoreFront, { quote: { salesEnabled: false, preparationPlanId: plans[1].id, plans } })
  assert.match(html, new RegExp('href="/hub/checkout/stock\\?plan=' + plans[1].id + '">Siapkan usaha Pro'))
  assert.ok(!html.includes('/hub/checkout/stock?plan=' + plans[0].id))
  assert.match(html, /Konsultasi paket Basic/)
  assert.match(html, /Langganan mandiri belum dibuka/)
})
test('reciprocal preparation presents native connection before any payment control',()=>{
  const waiting=render(StockCheckoutView,{...checkoutProps,preparationRequired:true})
  assert.match(waiting,/Siapkan koneksi &amp; lanjutkan/);assert.doesNotMatch(waiting,/Lanjutkan ke pembayaran/)
  const ready=render(StockCheckoutView,{...checkoutProps,preparationRequired:true,
    membershipPreparation:{companyId:own.companyId,instanceId:own.reservationId,commandId:id(22)}})
  assert.match(ready,/https:\/\/webzoka-stock-platform.vercel.app\/api\/auth\/stock-membership\/start/)
  assert.match(ready,/method="post"/);assert.match(ready,/Hubungkan Webzoka Business/)
  assert.doesNotMatch(ready,/Lanjutkan ke pembayaran|provider_token|access_token|name="amount"/)
})

test('checkout shows a clear 3-step progress indicator moving across workspace, access, and payment', () => {
  const step1 = render(StockCheckoutView, { ...checkoutProps, workspaces: [], selected: null })
  assert.match(step1, /Daftar usaha/)
  assert.match(step1, /Siapkan akses/)
  assert.match(step1, /Bayar &amp; aktifkan/)
  assert.match(step1, /Langkah 1 dari 3/)
  assert.doesNotMatch(step1, /Lanjutkan ke pembayaran/)

  const step2 = render(StockCheckoutView, { ...checkoutProps, preparationRequired: true })
  assert.match(step2, /Langkah 2 dari 3/)
  assert.match(step2, /Siapkan koneksi Webzoka Business/)

  const step3 = render(StockCheckoutView, checkoutProps)
  assert.match(step3, /Langkah 3 dari 3/)
  assert.match(step3, /Lanjutkan ke pembayaran/)
})

test('billing shows payment deadline for open invoices and triggers expiry sync after 30 minutes', () => {
  const recent = new Date(Date.now() - 5 * 60_000).toISOString()
  const stale = new Date(Date.now() - 45 * 60_000).toISOString()
  const openFresh = {
    ...own,
    invoices: [{ id: id(61), planId: plans[0].id, amount: 149000, status: 'awaiting_payment', createdAt: recent, paidAt: null }],
  }
  const freshHtml = render(StockBillingPanel, { billing: { status: 'ready', workspaces: [openFresh] } })
  assert.match(freshHtml, /Batas bayar:/)
  assert.match(freshHtml, /WIB/)
  assert.match(freshHtml, /Lanjutkan pembayaran/)
  assert.match(freshHtml, /Periksa pembayaran/)
  assert.doesNotMatch(freshHtml, /Batas bayar 30 menit telah lewat/)

  const openStale = {
    ...own,
    invoices: [{ id: id(62), planId: plans[0].id, amount: 149000, status: 'awaiting_payment', createdAt: stale, paidAt: null }],
  }
  const staleHtml = render(StockBillingPanel, { billing: { status: 'ready', workspaces: [openStale] } })
  assert.match(staleHtml, /Batas bayar 30 menit telah lewat/)
  assert.match(staleHtml, /Periksa ulang status/)
  assert.doesNotMatch(staleHtml, /Lanjutkan pembayaran/)

  const expiredClosed = {
    ...own,
    subscription: { planId: plans[0].id, status: 'inactive', expiresAt: null },
    invoices: [{ id: id(63), planId: plans[0].id, amount: 149000, status: 'failed', createdAt: stale, paidAt: null }],
  }
  const retryHtml = render(StockBillingPanel, { billing: { status: 'ready', workspaces: [expiredClosed] } })
  assert.match(retryHtml, /Buat tagihan baru/)
  assert.match(retryHtml, new RegExp(`/hub/checkout/stock\\?plan=${plans[0].id}&amp;company=${own.companyId}`))
})

test('expired invoice recovery action enforces 30-minute window, ownership, and dedup cooldown', async () => {
  const calls = []
  let invoiceStatus = 'awaiting_payment'
  let invoiceCreatedAt = new Date(Date.now() - 5 * 60_000).toISOString()
  const rateKeys = new Set()
  const api = loadStockModule('../app/hub/checkout/stock/actions.ts', {
    'next/navigation': { redirect: url => { throw Error('REDIRECT:' + url) } },
    '@/lib/stock-purchase-policy': stockPolicyFixture,
    '@/lib/stock-invoice-display': {
      getStockInvoiceExpiry: createdAt => {
        const ms = Date.parse(createdAt) + 30 * 60_000
        return { expiresAtMs: ms, expired: ms <= Date.now(), label: '12.00 WIB', dateLabel: '29 Des 2026' }
      },
    },
    '@/lib/rate-limit': {
      rateLimit: key => {
        if (rateKeys.has(key)) return { allowed: false, remaining: 0, retryAfter: 60 }
        rateKeys.add(key)
        return { allowed: true, remaining: 0, retryAfter: 60 }
      },
    },
    '@/lib/stock-self-payment': {
      readStockBillingAccount: async () => ({
        status: 'ready',
        workspaces: [{ ...own, invoices: [{ id: id(71), planId: plans[0].id, amount: 149000, status: invoiceStatus, createdAt: invoiceCreatedAt, paidAt: null }] }],
      }),
      startStockPurchase: async () => assert.fail('Must never create a charge'),
      rememberStockPurchase: async () => null,
    },
    '@/lib/stock-workspace-create': { STOCK_CHECKOUT_WORKSPACE_CREATION_ENABLED: false },
    '@/lib/stock-invoice-recovery': {
      refreshStockInvoice: async value => {
        calls.push(value)
        await new Promise(resolve => setTimeout(resolve, 10))
        invoiceStatus = 'failed'
      },
    },
  })
  assert.equal(await api.checkExpiredStockInvoiceAction(id(99)), 'unavailable')
  assert.equal(await api.checkExpiredStockInvoiceAction(id(71)), 'awaiting_payment')
  assert.deepEqual(calls, [], 'Must not reconcile before 30-minute checkout window')
  invoiceCreatedAt = new Date(Date.now() - 45 * 60_000).toISOString()
  const [r1, r2] = await Promise.all([api.checkExpiredStockInvoiceAction(id(71)), api.checkExpiredStockInvoiceAction(id(71))])
  assert.equal(r1, 'failed')
  assert.equal(r2, 'failed')
  assert.deepEqual(calls, [id(71)], 'Concurrent calls must deduplicate to a single refreshStockInvoice')
  invoiceStatus = 'awaiting_payment'
  assert.equal(await api.checkExpiredStockInvoiceAction(id(71)), 'awaiting_payment')
  assert.deepEqual(calls, [id(71)], 'Repeat call inside 60s cooldown must not re-hit provider')
})
test('paid-pending and active orders cannot present another payment; billing keeps invoice history', () => {
  for (const activation of ['pending', 'active']) {
    const selected = { ...own, activation, hasPaidContract: true, subscription: { planId: plans[0].id, status: 'active', expiresAt: '2099-11-01T00:00:00Z' },
      invoices: [{ id: id(9), planId: plans[0].id, amount: 149000, status: 'paid', createdAt: '2026-10-30T00:00:00Z', paidAt: '2026-10-30T00:00:00Z' }] }
    const html = render(StockCheckoutView, { ...checkoutProps, selected })
    assert.doesNotMatch(html, /Lanjutkan ke pembayaran/)
    const billing = render(StockBillingPanel, { billing: { status: 'ready', workspaces: [selected] } })
    assert.match(billing, /Riwayat tagihan/); assert.match(billing, /Lunas/); assert.doesNotMatch(billing, /Periksa pembayaran/)
    assert.equal(billing.includes('Periksa aktivasi'), activation === 'pending')
    assert.match(billing, /<summary>Lihat rincian tagihan<\/summary>/)
    assert.ok(billing.includes(`href="/hub/stock/invoices/${selected.companyId}/${id(9)}"`))
    assert.match(billing, /<dt>Tanggal bayar<\/dt><dd>30 Okt 2026<\/dd>/)
    assert.equal(billing.includes('Buka Webzoka Business'), activation === 'active')
    assert.doesNotMatch(billing, /Lanjutkan pembayaran|snap_token|midtrans_order_id/)
  }
})

test('billing links either tier renewal to the same workspace and closed sales disable checkout', () => {
  for (const [source, target] of [[plans[0], plans[1]], [plans[1], plans[0]]]) {
    const selected = { ...own, accessProtocol: 'membership', activation: 'suspended', hasPaidContract: true,
      subscription: { planId: source.id, status: 'active', expiresAt: '2026-01-01T00:00:00Z' } }
    const billing = { status: 'ready', workspaces: [selected] }
    const link = `/hub/checkout/stock?plan=${target.id}&amp;company=${selected.companyId}`
    assert.ok(render(StockBillingPanel, { billing }).includes(link))
    assert.ok(!render(StockBillingPanel, { billing, systemsOnly: true }).includes(link))
    const props = { ...checkoutProps, selected, plan: target, workspaces: [selected] }
    assert.match(render(StockCheckoutView, props), /Paket baru berlaku setelah pembayaran perpanjangan terverifikasi/)
    assert.match(render(StockCheckoutView, { ...props, salesEnabled: false }), /<button[^>]*disabled=""[^>]*>Lanjutkan ke pembayaran/)
    const blocked = render(StockCheckoutView, { ...props, result: 'renewal_seats' })
    assert.match(blocked, /Di Webzoka Business, buka Tim &amp; Akses/)
    assert.ok(blocked.includes(nativeTarget.ACTIVE_STOCK_ORIGIN + '/perpanjangan/tim?company=' + own.companyId))
  }
})
test('active membership workspaces use only the v2 native selection form when enabled', () => {
  const selected = { ...own, activation: 'active', accessProtocol: 'membership' }
  const billing = { status: 'ready', workspaces: [selected] }
  assert.doesNotMatch(render(StockBillingPanel, { billing }), /api\/auth\/|Buka (Webzoka Business|Stock)/)
  const { StockBillingPanel: EnabledBillingPanel } = loadHubUi('app/hub/_components/StockBillingPanel.tsx', {
    '@/lib/stock-membership-protocol': { STOCK_MEMBERSHIP_RUNTIME_ENABLED: true },
  })
  const html = render(EnabledBillingPanel, { billing })
  assert.match(html, /api\/auth\/stock-membership\/selection\/start/)
  assert.match(html, new RegExp(`name="companyId" value="${own.companyId}"`))
  assert.match(html, new RegExp(`name="reservationId" value="${own.reservationId}"`))
  assert.doesNotMatch(html, /api\/auth\/e1\/start/)
})

test('Systems launches paid Basic and Pro through native selection with each workspace selector', () => {
  const { StockBillingPanel: EnabledBillingPanel } = loadHubUi('app/hub/_components/StockBillingPanel.tsx', {
    '@/lib/stock-membership-protocol': { STOCK_MEMBERSHIP_RUNTIME_ENABLED: true },
  })
  const paid = ['Basic', 'Pro'].map((tier, index) => {
    const plan = plans.find(row => row.publicTier === tier.toLowerCase())
    assert.ok(plan, `Missing ${tier} in the approved plan fixture`)
    return { ...own, companyId: id(30 + index), reservationId: id(40 + index), companyName: `Fixture ${tier}`,
      activation: 'active', hasPaidContract: true, accessProtocol: 'membership',
      subscription: { planId: plan.id, status: 'active', expiresAt: '2099-12-31T00:00:00Z' } }
  })
  const suspended = { ...paid[0], companyId: id(51), reservationId: id(52), companyName: 'Suspended fixture', activation: 'suspended' }
  const conflict = render(EnabledBillingPanel, { billing: { status: 'ready', workspaces: [...paid, suspended] }, systemsOnly: true })
  assert.doesNotMatch(conflict, /<form|Pilih usaha|Buka (Webzoka Business|Stock)/)
  const html = [...paid, suspended].map(row => render(EnabledBillingPanel, { billing: {status:'ready',workspaces:[row]}, systemsOnly: true })).join('')
  const cards = [...html.matchAll(/<article id="stock-([^"]+)"[^>]*>([\s\S]*?)<\/article>/g)]
  assert.deepEqual(cards.map(([, companyId]) => companyId), [...paid, suspended].map(row => row.companyId))
  const commands = new Set()
  for (const [index, [, , card]] of cards.entries()) {
    const workspace = paid[index]
    if (!workspace) {
      assert.doesNotMatch(card, /<form\b|Buka (Webzoka Business|Stock)/)
      continue
    }
    const forms = [...card.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)]
    assert.equal(forms.length, 1)
    const [, attributes, form] = forms[0]
    assert.match(attributes, /method="post"/)
    assert.match(attributes, /action="https:\/\/webzoka-stock-platform\.vercel\.app\/api\/auth\/stock-membership\/selection\/start"/)
    const inputs = Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]+)"/g)].map(([, name, value]) => [name, value]))
    assert.deepEqual(Object.keys(inputs).sort(), ['commandId', 'companyId', 'reservationId'])
    assert.equal(inputs.companyId, workspace.companyId)
    assert.equal(inputs.reservationId, workspace.reservationId)
    assert.match(inputs.commandId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    commands.add(inputs.commandId)
  }
  assert.equal(commands.size, 2)
  assert.doesNotMatch(html, /api\/auth\/e1\/start|Riwayat tagihan|Lanjutkan pembayaran/)
})

test('Hub billing never exposes team management', () => {
  const { StockBillingPanel: EnabledBillingPanel } = loadHubUi('app/hub/_components/StockBillingPanel.tsx', {
    '@/lib/stock-membership-protocol': { STOCK_MEMBERSHIP_RUNTIME_ENABLED: true },
    '@/lib/stock-member-protocol': { STOCK_MEMBER_LIFECYCLE_ENABLED: true },
  })
  const workspace = { ...own, activation: 'suspended', accessProtocol: 'membership' }
  const billing = { status: 'ready', workspaces: [workspace] }
  assert.doesNotMatch(render(EnabledBillingPanel, { billing }), /stock\/team|Kelola tim Stock/)
  assert.doesNotMatch(render(StockBillingPanel, { billing }), /Kelola tim Stock/)
})

test('Server Actions reject financial fields and duplicate selectors before calling adapters', async () => {
  const calls = []
  const api = loadStockModule('../app/hub/checkout/stock/actions.ts', {
    'next/navigation': { redirect: url => { throw Error('REDIRECT:' + url) } },
    '@/lib/stock-invoice-display': {},
    '@/lib/rate-limit': {},
    '@/lib/stock-purchase-policy': stockPolicyFixture,
    '@/lib/stock-self-payment': { startStockPurchase: async value => { calls.push(value); return { status: 'pending' } }, rememberStockPurchase: async () => { calls.push('intent') } },
    '@/lib/stock-workspace-create': { STOCK_CHECKOUT_WORKSPACE_CREATION_ENABLED: false },
    '@/lib/stock-invoice-recovery': { refreshStockInvoice: async value => calls.push(['refresh', value]) },
  })
  for (const mutate of [form => form.set('price', '1'), form => form.set('period', 'yearly'), form => form.append('plan', plans[1].id), form => form.set('tenant_id', id(99)), form => form.set('company', 'foreign')]) {
    const form = new FormData(); form.set('plan', plans[0].id); form.set('company', own.companyId); mutate(form)
    await assert.rejects(api.submitStockPayment(form), /REDIRECT:\/hub\/store/)
  }
  assert.equal(calls.length, 0)
  const valid = new FormData(); valid.set('plan', plans[0].id); valid.set('company', own.companyId)
  await assert.rejects(api.submitStockPayment(valid), /result=pending/)
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ plan: plans[0].id, company: own.companyId }])
})

test('checkout renders workspace creation separately from payment and includes an explicit accessible name field', () => {
  const creation = { href: stockPolicyFixture.stockWorkspaceCreationPath(plans[0].id, id(11)), commandId: null }
  const existing = render(StockCheckoutView, { ...checkoutProps, salesEnabled: false, workspaceCreation: creation })
  assert.doesNotMatch(existing, /Tambahkan usaha|creation=/)
  const picker = render(StockCheckoutView, { ...checkoutProps, workspaces: [], selected: null, workspaceCreation: creation })
  assert.match(picker, /Tambahkan usaha/)
  assert.match(picker, /creation=70000000-0000-4000-8000-000000000011/)
  const form = render(StockCheckoutView, { ...checkoutProps, workspaces: [], selected: null, result: 'workspace_unconfirmed',
    workspaceCreation: { ...creation, commandId: id(11) } })
  assert.match(form, /for="workspace-name"/)
  assert.match(form, /name="creation" value="70000000-0000-4000-8000-000000000011"/)
  assert.match(form, /Kirim ulang nama usaha yang sama/)
  assert.doesNotMatch(form, /Lanjutkan ke pembayaran|name="company"/)
})

test('creation action preserves idempotency and trusts only the reserved Company and instance', async () => {
  const plan = plans[1].id, command = id(11), calls = []
  let outcome = { status: 'unconfirmed' }, exact = true
  const api = loadStockModule('../app/hub/checkout/stock/actions.ts', {
    'next/navigation': { redirect: url => { throw Error('REDIRECT:' + url) } },
    '@/lib/stock-purchase-policy': stockPolicyFixture,
    '@/lib/stock-workspace-create': { STOCK_CHECKOUT_WORKSPACE_CREATION_ENABLED: true,
      createStockWorkspace: async input => { calls.push(input); return outcome } },
    '@/lib/stock-self-payment': {
      startStockPurchase: async () => assert.fail('Workspace creation must never start a payment'),
      rememberStockPurchase: async (offer, company) => {
        calls.push([offer, company])
        return { companyId: company, reservationId: exact ? own.reservationId : id(99) }
      },
    },
    '@/lib/stock-invoice-recovery': {},
    '@/lib/stock-invoice-display': {},
    '@/lib/rate-limit': {},
  })
  function form() {
    const data = new FormData()
    data.set('plan', plan); data.set('creation', command); data.set('companyName', 'Usaha Kedua')
    return data
  }
  for (const invalid of [data => data.set('company', own.companyId), data => data.append('creation', command),
    data => data.set('amount', '1'), data => data.set('period', 'yearly')]) {
    const data = form(); invalid(data)
    await assert.rejects(api.createCheckoutStockWorkspace(data), /\/hub\/store/)
  }
  assert.equal(calls.length, 0)
  await assert.rejects(api.createCheckoutStockWorkspace(form()),
    error => error.message === 'REDIRECT:' + stockPolicyFixture.stockWorkspaceCreationPath(plan, command) + '&result=workspace_unconfirmed')
  outcome = { status: 'reserved', workspace: { companyId: own.companyId, instanceId: own.reservationId } }
  const target = stockPolicyFixture.stockCheckoutPath(plan, own.companyId)
  await assert.rejects(api.createCheckoutStockWorkspace(form()), error => error.message === 'REDIRECT:' + target)
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { commandId: command, companyName: 'Usaha Kedua' }, { commandId: command, companyName: 'Usaha Kedua' }, [plan, own.companyId],
  ])
  exact = false
  await assert.rejects(api.createCheckoutStockWorkspace(form()), error => error.message === 'REDIRECT:' + target + '&result=workspace_reserved')
})

// Optional deterministic visual fixture. Forms are inert; no Auth, gateway or DB.
if (process.env.STOCK_VISUAL_DIR) {
  const dir = process.env.STOCK_VISUAL_DIR; mkdirSync(dir, { recursive: true })
  const css = readFileSync(new URL('../app/hub/checkout/stock/checkout.module.css', import.meta.url), 'utf8')
  const billingCss = readFileSync(new URL('../app/hub/_components/stock-billing.module.css', import.meta.url), 'utf8')
  const fontVars = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Libre+Franklin:wght@500;600;700&family=Source+Sans+3:wght@400;500;600;700&display=swap"><style>:root{--hub-heading-font:'Libre Franklin';--hub-font:'Source Sans 3'}</style>`
  for (const [name, props] of [
    ['checkout-step1', { ...checkoutProps, workspaces: [], selected: null, sandbox: true }],
    ['checkout-step2', { ...checkoutProps, preparationRequired: true, sandbox: true }],
    ['checkout', { ...checkoutProps, sandbox: true }],
    ['workspace-choice', { ...checkoutProps, selected: null, workspaces: [own, { ...own, companyId: id(8), companyName: 'Usaha Kedua' }] }],
    ['activation-pending', { ...checkoutProps, selected: { ...own, activation: 'pending' } }],
  ]) {
    writeFileSync(`${dir}/${name}.html`, `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic Stock ${name}</title>${fontVars}<style>*{box-sizing:border-box}body{margin:0}${css}</style></head><body>${render(StockCheckoutView, props)}<script>document.addEventListener('submit',event=>event.preventDefault())</script></body></html>`)
  }
  const recent = new Date(Date.now() - 5 * 60_000).toISOString()
  const stale = new Date(Date.now() - 45 * 60_000).toISOString()
  for (const [name, ws] of [
    ['billing-open', { ...own, invoices: [{ id: id(81), planId: plans[1].id, amount: 359000, status: 'awaiting_payment', createdAt: recent, paidAt: null }] }],
    ['billing-expired', { ...own, invoices: [{ id: id(82), planId: plans[1].id, amount: 359000, status: 'awaiting_payment', createdAt: stale, paidAt: null }] }],
    ['billing-retry', { ...own, subscription: { planId: plans[1].id, status: 'inactive', expiresAt: null }, invoices: [{ id: id(83), planId: plans[1].id, amount: 359000, status: 'failed', createdAt: stale, paidAt: null }] }],
  ]) {
    writeFileSync(`${dir}/${name}.html`, `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic ${name}</title>${fontVars}<style>*{box-sizing:border-box}body{margin:0;background:#fafafa;padding:24px;font-family:var(--hub-font),sans-serif}${billingCss}</style></head><body><main style="max-width:960px;margin:auto">${render(StockBillingPanel, { billing: { status: 'ready', workspaces: [ws] } })}</main><script>document.addEventListener('submit',event=>event.preventDefault())</script></body></html>`)
  }
}
