import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'

function load(path) {
  const testModule = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(code, { module: testModule, exports: testModule.exports, Date })
  return testModule.exports
}

const billing = load('lib/dashboard-billing.ts')

test('resolveSubscriptionEndDate uses trial_ends_at for trial and current_period_end for active', () => {
  assert.equal(
    billing.resolveSubscriptionEndDate({
      status: 'trial',
      trial_ends_at: '2026-12-30T00:00:00Z',
      current_period_end: '2027-01-30T00:00:00Z',
    }),
    '2026-12-30T00:00:00Z',
  )
  assert.equal(
    billing.resolveSubscriptionEndDate({
      status: 'active',
      trial_ends_at: '2026-10-01T00:00:00Z',
      current_period_end: '2027-01-30T00:00:00Z',
    }),
    '2027-01-30T00:00:00Z',
  )
})

test('resolveInvoiceRef and resolveInvoicePaymentUrl prefer Duitku columns with safe fallbacks', () => {
  assert.equal(
    billing.resolveInvoiceRef({
      id: '12345678-aaaa-bbbb-cccc-1234567890ab',
      gateway_ref: 'WZ-SUB-2026-12345678-MON',
      midtrans_order_id: 'JA-SUB-2026-OLD',
    }),
    'WZ-SUB-2026-12345678-MON',
  )
  assert.equal(
    billing.resolveInvoiceRef({
      id: '12345678-aaaa-bbbb-cccc-1234567890ab',
      gateway_ref: null,
      midtrans_order_id: 'LEGACY-ORDER',
    }),
    'LEGACY-ORDER',
  )
  assert.equal(
    billing.resolveInvoicePaymentUrl({
      payment_url: 'https://sandbox.duitku.com/topup/v2/REF',
      redirect_url: 'https://old.example.test',
    }),
    'https://sandbox.duitku.com/topup/v2/REF',
  )
  assert.equal(
    billing.resolveInvoicePaymentUrl({ payment_url: 'javascript:alert(1)' }),
    null,
  )
})

test('isInvoiceStale flags only pending invoices older than threshold', () => {
  const now = new Date('2026-12-29T12:00:00Z')
  assert.equal(
    billing.isInvoiceStale({ status: 'awaiting_payment', created_at: '2026-12-29T09:00:00Z' }, now, 2),
    true,
  )
  assert.equal(
    billing.isInvoiceStale({ status: 'awaiting_payment', created_at: '2026-12-29T11:30:00Z' }, now, 2),
    false,
  )
  assert.equal(
    billing.isInvoiceStale({ status: 'paid', created_at: '2026-12-01T00:00:00Z' }, now, 2),
    false,
  )
})

test('formatRupiah formats positive values and safely handles null/invalid input', () => {
  assert.match(billing.formatRupiah(150000), /^Rp\s150\.000$/)
  assert.equal(billing.formatRupiah(null), 'Rp 0')
  assert.equal(billing.formatRupiah('not-a-number'), 'Rp 0')
})
