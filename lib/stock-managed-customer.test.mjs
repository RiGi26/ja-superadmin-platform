import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadStockModule } from './stock-self-payment-unit-harness.mjs'

const subject = '5f217a2e-dce9-4140-b35f-11a995ec5f44'
const session = '9ca78c0f-6111-4ce8-bdd3-032e4bc1759d'
const issuer = 'https://test.invalid'
function verify(options = {}) {
  let count = 0
  const api = loadStockModule('stock-managed-customer.ts', {
    '@/lib/core-registry-native': { verifyNativeAccount: (user, id) => { assert.equal(user.id, id); return user } },
    '@/lib/e1-realm': { CORE_E1_ORIGIN: issuer },
    '@/lib/superadmin': { isSuperadminEmail: () => Boolean(options.operator) },
    '@/lib/stock-managed-sandbox': { managedSandboxEnabled: () => !options.closed },
  })
  const now = Math.floor(Date.now() / 1000)
  return api.verifyManagedStockCustomer({
    auth: {
      getSession: async () => ({ data: { session: { access_token: ++count > 1 && options.change ? 'changed' : 'synthetic' } } }),
      getUser: async token => { assert.equal(token, 'synthetic'); return { data: { user: { id: subject } } } },
      getClaims: async token => { assert.equal(token, 'synthetic'); return { data: { claims: {
        sub: subject, session_id: session, iss: issuer + '/auth/v1', aud: 'authenticated', role: 'authenticated',
        iat: now - 10, exp: now + 60, ...options.claims,
      } } } },
    },
    rpc(name) {
      assert.equal(name, 'core_v2_stock_google_session')
      return { setHeader(key, value) {
        assert.equal(key, 'Authorization')
        assert.equal(value, 'Bearer synthetic')
        return { abortSignal: async () => ({ data: !options.revoked, error: options.error }) }
      } }
    },
  })
}
test('managed purchase requires a pinned live Google buyer and returns no credential', async () => {
  const buyer = await verify()
  assert.equal(buyer.subject, subject)
  assert.equal(buyer.session, session)
  assert.deepEqual(Object.keys(buyer).sort(), ['customer','session','subject','until'])
  for (const opts of [{ change: true }, { operator: true }, { closed: true }, { revoked: true }, { error: {} },
    { claims: { client_id: session } }, { claims: { iss: 'other' } }, { claims: { exp: 1 } }, { claims: { user_role: 'superadmin' } }]) {
    await assert.rejects(verify(opts))
  }
})
