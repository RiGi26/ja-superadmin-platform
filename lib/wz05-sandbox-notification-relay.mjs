import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const codespace = 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp'
const path = '/api/midtrans/wz05'
const port = 41805
const maxBody = 32 * 1024
const authorizationEnd = Date.parse('2026-12-25T09:27:00Z')
const exposureMinutes = { basic: 90, pro: 75, renewal: 75 }
const sandboxAmounts = { basic: '149000', pro: '359000' }

export function createWz05SandboxRelay({ signatureSecret, until, forward, now = Date.now, observe, tier = 'basic' }) {
  const startedAt = now()
  if (!signatureSecret?.trim() || typeof forward !== 'function' || typeof tier !== 'string' || !Object.hasOwn(exposureMinutes, tier)) {
    throw new Error('WZ05_RELAY_CONFIGURATION_DENIED')
  }
  if (!(until > startedAt && until <= Math.min(startedAt + exposureMinutes[tier] * 60_000, authorizationEnd))) {
    throw new Error('WZ05_RELAY_CONFIGURATION_DENIED')
  }
  const orderPattern = tier === 'renewal' ? /^WZ06-SUB-\d{4}-[A-F0-9]{8}-MON$/ : /^WZ05-SUB-\d{4}-[A-F0-9]{8}-MON$/
  const amounts = tier === 'renewal' ? Object.values(sandboxAmounts) : [sandboxAmounts[tier]]

  const record = state => {
    try { observe?.(state) } catch { /* The receipt must survive diagnostics failure. */ }
  }
  const server = createServer(async (request, response) => {
    const finish = (status, state) => {
      if (state) record(state)
      response.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Length': '0' })
      response.end()
    }
    if (request.method !== 'POST' || request.url !== path || now() >= until) return finish(404)
    record('received')
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '')) return finish(415, 'content_type_denied')
    if (Number(request.headers['content-length']) > maxBody) {
      response.setHeader('Connection', 'close')
      return finish(413, 'body_too_large')
    }

    let raw
    let payload
    try {
      const parts = []
      let length = 0
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        length += chunk.length
        if (length > maxBody) {
          response.setHeader('Connection', 'close')
          return finish(413, 'body_too_large')
        }
        parts.push(chunk)
      }
      raw = Buffer.concat(parts, length)
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
    } catch {
      return finish(400, 'malformed_body')
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return finish(400, 'malformed_body')
    const { order_id: order, status_code: status, gross_amount: amount, signature_key: signature } = payload
    if (typeof order !== 'string' || !orderPattern.test(order) ||
        typeof status !== 'string' || !/^\d{3}$/.test(status) ||
        !amounts.some(value => amount === value || amount === value + '.00') ||
        typeof signature !== 'string' || !/^[a-f0-9]{128}$/.test(signature)) return finish(403, 'order_shape_denied')
    const expected = createHash('sha512').update(order + status + amount + signatureSecret).digest()
    const remaining = until - now()
    if (remaining <= 0) return finish(403, 'lease_expired')
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return finish(403, 'signature_denied')
    record('signature_verified')

    try {
      const signal = AbortSignal.timeout(Math.min(5000, remaining))
      const accepted = await forward(raw, signal)
      if (accepted && !signal.aborted && now() < until) return finish(200, 'upstream_acknowledged')
      finish(503, signal.aborted ? 'upstream_timeout' : 'upstream_rejected')
    } catch {
      finish(503, 'upstream_failed')
    }
  })
  server.requestTimeout = 6000
  server.headersTimeout = 5000
  server.keepAliveTimeout = 1000
  server.maxConnections = 8
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  const callback = `https://${codespace}-${port}.app.github.dev${path}`
  if (env.CODESPACE_NAME !== codespace || env.WZ05_SANDBOX_CALLBACK_URL !== callback ||
      env.NEXT_PUBLIC_SUPABASE_URL !== 'https://mcvekinhgcqygfddyifs.supabase.co' ||
      env.WEBZOKA_HUB_APP_URL !== 'http://localhost:3000' ||
      env.BILLING_SANDBOX_UAT_ENABLED !== 'true' || env.MIDTRANS_SERVER_KEY || env.MIDTRANS_SERVER_KEY_PRODUCTION) {
    throw new Error('WZ05_RELAY_REALM_DENIED')
  }
  const until = Date.parse(env.WZ05_SANDBOX_UNTIL ?? '')
  const lastReported = new Map()
  const server = createWz05SandboxRelay({
    signatureSecret: env.WZ05_SANDBOX_SIGNATURE_SECRET,
    until,
    tier: env.WZ06_PRIVATE_UNTIL ? 'renewal' : env.WZ05_SANDBOX_TIER,
    observe(state) {
      const now = Date.now()
      if (now - (lastReported.get(state) ?? 0) < 10_000) return
      lastReported.set(state, now)
      console.info('wz05_webhook', JSON.stringify({ at: new Date(now).toISOString(), state }))
    },
    async forward(raw, signal) {
      const upstream = await fetch('http://localhost:3000/api/billing/webhook', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json' }, body: raw,
      })
      await upstream.body?.cancel()
      return upstream.status === 200
    },
  })
  server.listen(port, '127.0.0.1')
  setTimeout(() => {
    server.close()
    server.closeAllConnections()
  }, until - Date.now()).unref()
}
