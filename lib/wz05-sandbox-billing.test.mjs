import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadStockModule } from './stock-self-payment-unit-harness.mjs'

const order = 'WZ05-SUB-2026-A12BC3D4-MON'
const invoice = 'a12bc3d4-0000-4000-8000-000000000005'
const transaction = '2f26e96e-0d00-498b-9768-0b087ce47443'
const link = 'https://app.sandbox.midtrans.com/snap/v4/redirection/synthetic'
const basicPlan = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2001'
const proPlan = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2002'
const actor = { subject: 'core-subject', session: 'native-session', until: 'bound-identity-expiry',
  companyId: 'company', planId: basicPlan }
const notification = { orderId: order, statusCode: '200', grossAmount: '149000.00', signatureKey: 'synthetic' }

function harness(options = {}) {
  const calls = []
  let sent = false
  let savedRedirect
  const order = options.renewal ? 'WZ06-SUB-2026-A12BC3D4-MON' : notification.orderId
  const amount = options.tier === 'pro' ? 359000 : 149000
  const env = { WZ05_SANDBOX_UNTIL: new Date(Date.now() + (options.remaining ?? 35) * 60_000).toISOString(),
    WZ05_RECOVERY_ONLY: options.recoveryOnly ? 'true' : undefined, WZ05_SANDBOX_TIER: options.tier,
    WZ05_SANDBOX_SIGNATURE_SECRET: options.noSignatureSecret ? undefined : 'synthetic-signature-secret',
    ...(options.renewal ? {
      WZ06_PRIVATE_UNTIL: new Date(Date.now() + 60 * 60_000).toISOString(),
      CODESPACE_NAME: 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp', WEBZOKA_HUB_APP_URL: 'http://localhost:3000',
      NEXT_PUBLIC_SUPABASE_URL: 'https://mcvekinhgcqygfddyifs.supabase.co',
    } : {}) }
  const trialOffer = loadStockModule('./wz05-trial-offer.ts', {
    '@/lib/plan-catalog': { APPROVED_OFFERS: [
      { platform: 'stock', publicTier: 'basic', id: basicPlan, name: 'Basic', price: 149000, contract: { portal_tier: 'starter' } },
      { platform: 'stock', publicTier: 'pro', id: proPlan, name: 'Pro', price: 359000, contract: { portal_tier: 'growth' } },
    ] },
  }, { process: { env } })
  const midtransPayment = options.statusResponse && loadStockModule('./midtrans-payment.ts', {
    '@/lib/midtrans': {
      normalizeOrderMode: mode => mode,
      midtransConfigForMode: mode => ({ mode, statusApiUrl: 'https://api.sandbox.midtrans.com/v2', serverKey: 'synthetic-key' }),
    },
  }, { async fetch(url) {
    assert.equal(url, `https://api.sandbox.midtrans.com/v2/${order}/status`)
    calls.push(['status', order])
    return Response.json({ order_id: order, gross_amount: `${amount}.00`, currency: 'IDR',
      transaction_id: transaction, payment_type: 'bank_transfer', va_numbers: [{ bank: 'bca' }], ...options.statusResponse })
  } })
  const api = loadStockModule('./wz05-sandbox-billing.ts', {
    '@/lib/wz05-hosted': { hostedBasicEnabled: () => !!options.hosted, hostedHub: 'https://hub.webzoka.com' },
    '@/lib/wz05-trial-offer': trialOffer,
    '@/lib/billing-sandbox-uat': {
      isRetainedDevSandboxOrder: (identifier, mode) => identifier === order && mode === 'sandbox',
      sandboxNotificationHeaders: () => ({ 'X-Override-Notification': 'https://isolated.example/api/midtrans/wz05' }),
    },
    '@/lib/midtrans': {
      midtransConfigForMode: mode => {
        assert.equal(mode, 'sandbox')
        return { snapApiUrl: 'https://app.sandbox.midtrans.com/snap/v1/transactions', serverKey: 'synthetic-key' }
      },
      verifyMidtransSignature: input => input.mode === 'sandbox' &&
        input.signatureSecret === (options.hosted ? undefined : 'synthetic-signature-secret') && options.signature !== false,
    },
    '@/lib/midtrans-payment': midtransPayment || {
      async readVerifiedMidtransPayment(row) {
        calls.push(['status', row.midtrans_order_id])
        return { data: { order_id: order, transaction_id: transaction, va_numbers: [{ bank: options.bank ?? 'bca' }] },
          status: options.status ?? 'settlement', paid: true, mode: 'sandbox', amount, paymentType: 'bank_transfer' }
      },
    },
    '@/lib/stock-purchase-policy': { safeStockPaymentRedirect: (url, mode) => url === link && mode === 'sandbox' ? link : null },
    '@/lib/wz05-core-transport': {
      wz05CorePreparationEnabled: () => options.enabled !== false,
      async executeWz05CoreOperation(name, params) {
        calls.push([name, ...params])
        if (name === 'claimOrder' || name === 'claimProOrder' || name === 'claimRenewal') {
          if (options.missingProClaim && name === 'claimProOrder') return { error: { code: '42883' }, data: null }
          if (sent) return { error: null, data: options.replayStored && savedRedirect
            ? { state: 'checkout', redirectUrl: savedRedirect } : { state: 'pending' } }
          sent = true
          return { error: null, data: { state: 'reserved', orderId: order, invoiceId: invoice,
            amount: options.reservedAmount ?? amount, companyName: 'Synthetic company' } }
        }
        if (name === 'saveCheckout' || name === 'saveRenewalCheckout') {
          savedRedirect = params[1]
          return { error: null, data: true }
        }
        if (['invoice', 'ownedInvoice', 'renewalOrder', 'ownedRenewalOrder'].includes(name)) return { error: null,
          data: options.unknownInvoice ? null : { midtrans_order_id: order, midtrans_mode: 'sandbox', amount: options.invoiceAmount ?? amount } }
        if ((name === 'recordPayment' && params[1] === 'pending') ||
            (name === 'recordRenewal' && JSON.parse(params[1]).transaction_status === 'pending')) {
          return { error: null, data: { state: 'pending' } }
        }
        if (name === 'recordPayment' || name === 'recordRenewal') return { error: null, data: { state: 'paid', invoiceId: invoice } }
        throw Error(name)
      },
    },
  }, {
    process: { env },
    async fetch(url, init) {
      calls.push(['gateway', url])
      assert.equal(url, 'https://app.sandbox.midtrans.com/snap/v1/transactions')
      assert.equal(init.redirect, 'error')
      assert.equal(init.headers['X-Override-Notification'], 'https://isolated.example/api/midtrans/wz05')
      const body = JSON.parse(init.body)
      assert.equal(body.callbacks.finish, options.hosted ? 'https://hub.webzoka.com/account?view=billing' : 'http://localhost:3000/hub/account?view=billing')
      assert.deepEqual(body.transaction_details, { order_id: order, gross_amount: amount })
      assert.equal(body.item_details[0]?.id, options.tier === 'pro' ? 'stock-growth-monthly' : 'stock-starter-monthly')
      assert.deepEqual(body.enabled_payments, ['bca_va'])
      assert.deepEqual(body.expiry, { unit: 'minutes', duration: 20 })
      assert.deepEqual(body.customer_details, { first_name: 'Synthetic company' })
      if (options.lost) throw Error('lost gateway result')
      return Response.json({ token: 'synthetic', redirect_url: options.redirect ?? link })
    },
  })
  return { api, calls, order }
}

test('hosted Basic returns to Hub, verifies provider status and reuses the invoice', async () => {
  const h = harness({ hosted: true, replayStored: true })
  assert.equal((await h.api.startWz05SandboxCheckout(actor)).redirectUrl, link)
  assert.equal((await h.api.startWz05SandboxCheckout(actor)).redirectUrl, link)
  assert.equal((await h.api.recordWz05SandboxNotification(notification)).state, 'paid')
  assert.deepEqual(h.calls.map(item => item[0]), ['claimOrder', 'gateway', 'saveCheckout', 'claimOrder', 'invoice', 'status', 'recordPayment'])
})

test('renewal reuses Sandbox checkout and routes only the two approved contracts into the separate ledger', async () => {
  for (const [tier, plan, amount] of [['basic', basicPlan, 149000], ['pro', proPlan, 359000]]) {
    const h = harness({ renewal: true, tier })
    const selected = { ...actor, planId: plan }
    assert.equal((await h.api.startWz05SandboxCheckout(selected)).status, 'checkout')
    assert.equal((await h.api.startWz05SandboxCheckout(selected)).status, 'pending')
    assert.deepEqual(h.calls.map(item => item[0]), ['claimRenewal', 'gateway', 'saveRenewalCheckout', 'claimRenewal'])
    assert.equal(h.calls[0].at(-1), plan)
    assert.equal((await h.api.recordWz05SandboxNotification(notification)).state, 'ignored')
    assert.equal((await h.api.recordWz05SandboxNotification({ ...notification, orderId: h.order, grossAmount: amount + '.00' })).state, 'paid')
    assert.deepEqual(h.calls.slice(-3).map(item => item[0]), ['renewalOrder', 'status', 'recordRenewal'])
  }
})

test('WZ-06 acknowledges verified BCA pending status without treating the notification as a settlement', async () => {
  for (const [tier, amount] of [['basic', 149000], ['pro', 359000]]) {
    const statusResponse = { status_code: '201', transaction_status: 'pending' }
    const h = harness({ renewal: true, tier, statusResponse })
    const delivery = { ...notification, orderId: h.order, statusCode: '201', grossAmount: amount + '.00' }
    assert.equal((await h.api.recordWz05SandboxNotification(delivery)).state, 'pending')
    assert.deepEqual(h.calls.map(item => item[0]), ['renewalOrder', 'status', 'recordRenewal'])
    assert.equal(JSON.parse(h.calls.at(-1)[2]).transaction_status, 'pending')

    const incomplete = harness({ renewal: true, tier, statusResponse: { ...statusResponse, va_numbers: [] } })
    await assert.rejects(incomplete.api.recordWz05SandboxNotification(delivery), /WZ06_STATUS_MISMATCH/)
    assert.deepEqual(incomplete.calls.map(item => item[0]), ['renewalOrder', 'status'])
  }
})

test('checkout requires a full Sandbox lease and reserves before the sole provider request', async () => {
  for (const options of [{ remaining: 20 }, { enabled: false }]) {
    const closed = harness(options)
    assert.equal((await closed.api.startWz05SandboxCheckout(actor)).status, 'closed')
    assert.deepEqual(closed.calls, [])
  }
  const opened = harness()
  assert.equal((await opened.api.startWz05SandboxCheckout(actor)).redirectUrl, link)
  assert.deepEqual(opened.calls.map(call => call[0]), ['claimOrder', 'gateway', 'saveCheckout'])
})

test('simultaneous Basic requests dispatch once and a later retry reuses the stored checkout', async () => {
  const h = harness({ replayStored: true })
  const [first, second] = await Promise.all([h.api.startWz05SandboxCheckout(actor), h.api.startWz05SandboxCheckout(actor)])
  assert.deepEqual([first.status, second.status], ['checkout', 'pending'])
  const replay = await h.api.startWz05SandboxCheckout(actor)
  assert.equal(replay.status, 'checkout')
  assert.equal(replay.redirectUrl, first.redirectUrl)
  assert.deepEqual(h.calls.map(call => call[0]), ['claimOrder', 'claimOrder', 'gateway', 'saveCheckout', 'claimOrder'])
})

test('a signed Basic settlement notice remains pending when the independent provider status is pending', async () => {
  const h = harness({ statusResponse: { status_code: '201', transaction_status: 'pending' } })
  assert.equal((await h.api.recordWz05SandboxNotification(notification)).state, 'pending')
  assert.deepEqual(h.calls, [['invoice', order], ['status', order], ['recordPayment', order, 'pending', transaction, 149000]])
})

test('Pro selects a distinct database claim, enforces Rp359000 and never falls through to Basic', async () => {
  const h = harness({ tier: 'pro' })
  assert.equal((await h.api.startWz05SandboxCheckout(actor)).status, 'closed')
  assert.deepEqual(h.calls, [])
  assert.equal((await h.api.startWz05SandboxCheckout({ ...actor, planId: proPlan })).status, 'checkout')
  assert.deepEqual(h.calls.map(call => call[0]), ['claimProOrder', 'gateway', 'saveCheckout'])
  assert.equal((await h.api.recordWz05SandboxNotification(notification)).state, 'ignored')
  assert.equal((await h.api.recordWz05SandboxNotification({ ...notification, grossAmount: '359000.00' })).state, 'paid')
  assert.deepEqual(h.calls.at(-1), ['recordPayment', order, 'settlement', transaction, 359000])

  const mismatch = harness({ tier: 'pro', reservedAmount: 149000, invoiceAmount: 149000 })
  assert.equal((await mismatch.api.startWz05SandboxCheckout({ ...actor, planId: proPlan })).status, 'pending')
  assert.deepEqual(mismatch.calls.map(call => call[0]), ['claimProOrder'])
  await assert.rejects(mismatch.api.recordWz05SandboxNotification({ ...notification, grossAmount: '359000.00' }),
    /WZ05_SANDBOX_INVOICE_MISMATCH/)
  assert.deepEqual(mismatch.calls.map(call => call[0]), ['claimProOrder', 'invoice'])

  const closed = harness({ tier: 'pro', missingProClaim: true })
  assert.equal((await closed.api.startWz05SandboxCheckout({ ...actor, planId: proPlan })).status, 'unavailable')
  assert.deepEqual(closed.calls.map(call => call[0]), ['claimProOrder'])
})

test('an owned invoice refresh independently checks the Sandbox and never creates an order', async () => {
  const h = harness({ signature: false, recoveryOnly: true })
  assert.equal((await h.api.startWz05SandboxCheckout(actor)).status, 'closed')
  assert.equal((await h.api.recordWz05SandboxNotification(notification)).state, 'ignored')
  assert.equal((await h.api.refreshWz05SandboxInvoice(invoice, 'company', 'owner')).state, 'paid')
  assert.deepEqual(h.calls, [['ownedInvoice', invoice, 'company', 'owner'], ['status', order],
    ['recordPayment', order, 'settlement', transaction, 149000]])
  const denied = harness({ unknownInvoice: true })
  assert.equal((await denied.api.refreshWz05SandboxInvoice(invoice, 'foreign', 'owner')).state, 'ignored')
  assert.deepEqual(denied.calls, [['ownedInvoice', invoice, 'foreign', 'owner']])
})

test('an uncertain dispatch or foreign redirect never produces a second order or writes a checkout URL', async () => {
  for (const options of [{ lost: true }, { redirect: 'https://app.midtrans.com/snap/v4/redirection/foreign' }]) {
    const h = harness(options)
    assert.equal((await h.api.startWz05SandboxCheckout(actor)).status, 'pending')
    assert.equal((await h.api.startWz05SandboxCheckout(actor)).status, 'pending')
    assert.deepEqual(h.calls.map(call => call[0]), ['claimOrder', 'gateway', 'claimOrder'])
  }
})

test('only the known Sandbox invoice and independently verified BCA settlement reach persistence', async () => {
  const h = harness()
  assert.equal((await h.api.recordWz05SandboxNotification(notification)).state, 'paid')
  assert.deepEqual(h.calls, [['invoice', order], ['status', order], ['recordPayment', order, 'settlement', transaction, 149000]])
  const badSignature = harness({ signature: false })
  assert.equal((await badSignature.api.recordWz05SandboxNotification(notification)).state, 'ignored')
  assert.deepEqual(badSignature.calls, [])
  const noSignatureSecret = harness({ noSignatureSecret: true })
  assert.equal((await noSignatureSecret.api.recordWz05SandboxNotification(notification)).state, 'ignored')
  assert.deepEqual(noSignatureSecret.calls, [])
  for (const options of [{ bank: 'bni' }, { status: 'capture' }]) {
    const badStatus = harness(options)
    await assert.rejects(badStatus.api.recordWz05SandboxNotification(notification), /WZ05_SANDBOX_STATUS_MISMATCH/)
    assert.deepEqual(badStatus.calls.map(call => call[0]), ['invoice', 'status'])
  }
})
