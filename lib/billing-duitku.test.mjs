// Offline unit tests for Duitku POP adapter, signatures, and callback route.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(relPath, deps = {}, globals = {}) {
  const mod = { exports: {} }
  const source = readFileSync(join(root, relPath), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(
    code,
    {
      module: mod,
      exports: mod.exports,
      Buffer,
      URL,
      URLSearchParams,
      Date,
      console: { warn: () => {}, error: () => {} },
      process: { env: globals.env ?? {} },
      fetch: globals.fetch,
      require(name) {
        if (name === 'node:crypto') return crypto
        if (name in deps) return deps[name]
        throw new Error(`Unexpected dependency: ${name}`)
      },
    },
    { filename: relPath },
  )
  return mod.exports
}

const SANDBOX_ENV = {
  DUITKU_MERCHANT_CODE_SANDBOX: 'DS12345',
  DUITKU_API_KEY_SANDBOX: 'sandbox-secret-key',
  DUITKU_MERCHANT_CODE_PRODUCTION: 'D99999',
  DUITKU_API_KEY_PRODUCTION: 'prod-secret-key',
  DUITKU_CALLBACK_URL: 'https://superadmin.webzoka.com/api/billing/callback/duitku',
}

test('Duitku POP signatures match official SHA-256 and MD5 formulas', () => {
  const duitku = loadTs(
    'lib/payments/duitku.ts',
    { '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('unused') } } },
    { env: SANDBOX_ENV },
  )

  const expectedCreate = crypto
    .createHash('sha256')
    .update('DS123451700000000000sandbox-secret-key')
    .digest('hex')
  assert.equal(
    duitku.signDuitkuCreateInvoice({
      merchantCode: 'DS12345',
      timestamp: '1700000000000',
      apiKey: 'sandbox-secret-key',
    }),
    expectedCreate,
  )

  const expectedStatus = crypto
    .createHash('md5')
    .update('DS12345WZ-SUB-2026-ABCD1234-MONsandbox-secret-key')
    .digest('hex')
  assert.equal(
    duitku.signDuitkuTransactionStatus({
      merchantCode: 'DS12345',
      merchantOrderId: 'WZ-SUB-2026-ABCD1234-MON',
      apiKey: 'sandbox-secret-key',
    }),
    expectedStatus,
  )

  const validSig = duitku.signDuitkuCallback({
    merchantCode: 'DS12345',
    amount: '150000',
    merchantOrderId: 'WZ-SUB-2026-ABCD1234-MON',
    apiKey: 'sandbox-secret-key',
  })
  assert.equal(
    duitku.verifyDuitkuCallbackSignature({
      mode: 'sandbox',
      payload: {
        merchantCode: 'DS12345',
        amount: '150000',
        merchantOrderId: 'WZ-SUB-2026-ABCD1234-MON',
        resultCode: '00',
        signature: validSig,
      },
    }),
    true,
  )

  // Money-safety: sandbox signature must fail production mode verification,
  // wrong merchantCode, or tampered amount.
  assert.equal(
    duitku.verifyDuitkuCallbackSignature({
      mode: 'production',
      payload: {
        merchantCode: 'DS12345',
        amount: '150000',
        merchantOrderId: 'WZ-SUB-2026-ABCD1234-MON',
        resultCode: '00',
        signature: validSig,
      },
    }),
    false,
  )
  assert.equal(
    duitku.verifyDuitkuCallbackSignature({
      mode: 'sandbox',
      payload: {
        merchantCode: 'DS12345',
        amount: '100',
        merchantOrderId: 'WZ-SUB-2026-ABCD1234-MON',
        resultCode: '00',
        signature: validSig,
      },
    }),
    false,
  )
})

test('duitkuAdapter.createInvoice sends POP headers and maps response cleanly', async () => {
  const requests = []
  const duitku = loadTs(
    'lib/payments/duitku.ts',
    { '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('unused') } } },
    {
      env: SANDBOX_ENV,
      fetch: async (url, init) => {
        requests.push({ url, headers: init.headers, body: JSON.parse(init.body) })
        return {
          ok: true,
          status: 200,
          json: async () => ({
            merchantCode: 'DS12345',
            reference: 'D261229REF001',
            paymentUrl: 'https://sandbox.duitku.com/topup/v2/D261229REF001',
            statusCode: '00',
            statusMessage: 'SUCCESS',
          }),
        }
      },
    },
  )

  const res = await duitku.duitkuAdapter.createInvoice({
    orderId: 'WZ-SUB-2026-11112222-MON',
    amount: 250000,
    productDetails: 'Langganan Stock Growth (Bulanan) — Webzoka',
    customerName: 'Toko Maju',
    customerEmail: 'owner@tokomaju.id',
    customerPhone: '628123456789',
    returnUrl: 'https://hub.webzoka.com/billing/selesai?inv=inv-1',
    mode: 'sandbox',
  })

  assert.equal(res.ok, true)
  assert.equal(res.reference, 'D261229REF001')
  assert.equal(res.paymentUrl, 'https://sandbox.duitku.com/topup/v2/D261229REF001')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://api-sandbox.duitku.com/api/merchant/createInvoice')
  assert.equal(requests[0].headers['x-duitku-merchantcode'], 'DS12345')
  assert.ok(requests[0].headers['x-duitku-signature'])
  assert.ok(requests[0].headers['x-duitku-timestamp'])
  assert.equal(requests[0].body.paymentAmount, 250000)
  assert.equal(requests[0].body.callbackUrl, 'https://superadmin.webzoka.com/api/billing/callback/duitku')
})

test('duitkuAdapter.checkStatus maps status codes 00/01/02 accurately', async () => {
  const responses = [
    { statusCode: '00', statusMessage: 'SUCCESS', amount: '250000', reference: 'REF-1', paymentCode: 'BC' },
    { statusCode: '01', statusMessage: 'PROCESS', amount: '250000', reference: 'REF-1' },
    { statusCode: '02', statusMessage: 'EXPIRED', amount: '250000', reference: 'REF-1' },
  ]
  let idx = 0
  const duitku = loadTs(
    'lib/payments/duitku.ts',
    { '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('unused') } } },
    {
      env: SANDBOX_ENV,
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => responses[idx++],
      }),
    },
  )

  const paid = await duitku.duitkuAdapter.checkStatus({ orderId: 'ORD-1', mode: 'sandbox' })
  assert.equal(paid.ok, true)
  assert.equal(paid.status, 'paid')
  assert.equal(paid.amount, 250000)
  assert.equal(paid.paymentType, 'BC')

  const pending = await duitku.duitkuAdapter.checkStatus({ orderId: 'ORD-1', mode: 'sandbox' })
  assert.equal(pending.status, 'pending')

  const expired = await duitku.duitkuAdapter.checkStatus({ orderId: 'ORD-1', mode: 'sandbox' })
  assert.equal(expired.status, 'expired')
})

test('getDuitkuKeyStatus reports boolean availability without exposing secrets', () => {
  const duitku = loadTs(
    'lib/payments/duitku.ts',
    { '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('unused') } } },
    { env: { DUITKU_MERCHANT_CODE_SANDBOX: 'DS1', DUITKU_API_KEY_SANDBOX: 'K1' } },
  )
  assert.deepEqual({ ...duitku.getDuitkuKeyStatus() }, { sandbox: true, production: false })
})

test('Duitku callback route validates signature, enforces amount match, and marks paid', async () => {
  const paidCalls = []
  const logCalls = []
  const duitku = loadTs(
    'lib/payments/duitku.ts',
    {
      '@/lib/supabase/admin': {
        createAdminClient: () => ({
          from: () => ({
            insert: async (row) => {
              logCalls.push(row)
              return { error: null }
            },
          }),
        }),
      },
    },
    { env: SANDBOX_ENV },
  )

  const route = loadTs(
    'app/api/billing/callback/duitku/route.ts',
    {
      'next/server': {
        NextResponse: {
          json: (body, init) => ({ status: init?.status ?? 200, body }),
        },
      },
      '@/lib/supabase/admin': {
        createAdminClient: () => ({
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'inv-1',
                    amount: 150000,
                    status: 'awaiting_payment',
                    gateway_mode: 'sandbox',
                  },
                }),
              }),
            }),
          }),
        }),
      },
      '@/lib/payments': duitku,
      '@/lib/billing': {
        markInvoicePaid: async (args) => {
          paidCalls.push(args)
          return { firstTransition: true, tenantId: 't-1' }
        },
        markInvoiceStatus: async () => {},
      },
    },
    { env: SANDBOX_ENV },
  )

  const makeFormRequest = (fields) => ({
    headers: { get: () => 'application/x-www-form-urlencoded' },
    text: async () => new URLSearchParams(fields).toString(),
  })

  // 1. Invalid signature -> 400
  const badSigRes = await route.POST(
    makeFormRequest({
      merchantCode: 'DS12345',
      amount: '150000',
      merchantOrderId: 'WZ-SUB-2026-INV1-MON',
      resultCode: '00',
      signature: 'deadbeef',
    }),
  )
  assert.equal(badSigRes.status, 400)
  assert.equal(paidCalls.length, 0)

  // 2. Valid signature but tampered amount (amount != invoice.amount) -> 400
  const wrongAmountSig = duitku.signDuitkuCallback({
    merchantCode: 'DS12345',
    amount: '1000',
    merchantOrderId: 'WZ-SUB-2026-INV1-MON',
    apiKey: 'sandbox-secret-key',
  })
  const badAmountRes = await route.POST(
    makeFormRequest({
      merchantCode: 'DS12345',
      amount: '1000',
      merchantOrderId: 'WZ-SUB-2026-INV1-MON',
      resultCode: '00',
      signature: wrongAmountSig,
    }),
  )
  assert.equal(badAmountRes.status, 400)
  assert.equal(paidCalls.length, 0)

  // 3. Valid signature + exact amount + resultCode 00 -> 200 & markInvoicePaid called
  const goodSig = duitku.signDuitkuCallback({
    merchantCode: 'DS12345',
    amount: '150000',
    merchantOrderId: 'WZ-SUB-2026-INV1-MON',
    apiKey: 'sandbox-secret-key',
  })
  const okRes = await route.POST(
    makeFormRequest({
      merchantCode: 'DS12345',
      amount: '150000',
      merchantOrderId: 'WZ-SUB-2026-INV1-MON',
      resultCode: '00',
      paymentCode: 'SP',
      reference: 'D261229REF009',
      signature: goodSig,
    }),
  )
  assert.equal(okRes.status, 200)
  assert.equal(paidCalls.length, 1)
  assert.equal(paidCalls[0].orderId, 'WZ-SUB-2026-INV1-MON')
  assert.equal(paidCalls[0].paymentType, 'SP')
  assert.equal(paidCalls[0].reference, 'D261229REF009')
  assert.equal(logCalls.length, 3)
})
