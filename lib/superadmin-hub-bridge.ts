// Pure HMAC signing & URL allowlist helpers for Superadmin -> Hub internal ops bridge.
import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'

export const HUB_OPS_DOMAIN = 'webzoka.superadmin.ops.v1'
export const DEFAULT_HUB_OPS_URL = 'https://hub.webzoka.com'
export const DUITKU_STOCK_ORDER_RE = /^(?:DK-)?(WZ08-SUB-\d{4}-[A-F0-9]{8}-MON)$/

export const HubOpsRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('retry_stock_activation'),
    tenantId: z.string().uuid(),
    invoiceId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    action: z.literal('reconcile_duitku_invoice'),
    orderRef: z.string().regex(DUITKU_STOCK_ORDER_RE),
  }).strict(),
  z.object({
    action: z.literal('retry_authority_event'),
    eventId: z.string().uuid(),
  }).strict(),
])

export type HubOpsRequest = z.infer<typeof HubOpsRequestSchema>

export const HubOpsResponseSchema = z.object({
  ok: z.boolean(),
  action: z.string(),
  status: z.string().optional(),
  paid: z.boolean().optional(),
  pending: z.boolean().optional(),
  activation: z.string().optional(),
  error: z.string().optional(),
})

export type HubOpsResponse = z.infer<typeof HubOpsResponseSchema>

export function signHubOpsRequest(
  secret: string,
  timestamp: string,
  nonce: string,
  body: string,
): string {
  return createHmac('sha256', secret)
    .update(`${HUB_OPS_DOMAIN}\n${timestamp}\n${nonce}\n${body}`)
    .digest('hex')
}

export function normalizeDuitkuStockOrderRef(raw: string): string | null {
  const match = raw.trim().toUpperCase().match(DUITKU_STOCK_ORDER_RE)
  return match ? match[1] : null
}

export function resolveHubOpsEndpoint(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env.HUB_OPS_URL?.trim() || DEFAULT_HUB_OPS_URL
  try {
    const parsed = new URL(raw)
    if (parsed.username || parsed.password) return null
    const host = parsed.hostname.toLowerCase()
    const isProdHub = parsed.protocol === 'https:' && host === 'hub.webzoka.com'
    const isLocalDev =
      env.NODE_ENV !== 'production' &&
      parsed.protocol === 'http:' &&
      (host === '127.0.0.1' || host === 'localhost')
    if (!isProdHub && !isLocalDev) return null
    return `${parsed.origin}/api/internal/ops`
  } catch {
    return null
  }
}

export function isHubOpsBridgeConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const secret = env.SUPERADMIN_OPS_SECRET?.trim() ?? ''
  return secret.length >= 32 && resolveHubOpsEndpoint(env) !== null
}

export type HubOpsCallResult =
  | { ok: true; data: HubOpsResponse }
  | { ok: false; status: number; code: 'not_configured' | 'upstream_error' | 'invalid_response'; error: string }

export async function callHubOpsBridge(payload: HubOpsRequest): Promise<HubOpsCallResult> {
  const secret = process.env.SUPERADMIN_OPS_SECRET?.trim() ?? ''
  const endpoint = resolveHubOpsEndpoint()
  if (secret.length < 32 || !endpoint) {
    return {
      ok: false,
      status: 503,
      code: 'not_configured',
      error: 'Bridge internal Customer Hub belum dikonfigurasi (SUPERADMIN_OPS_SECRET).',
    }
  }

  const body = JSON.stringify(payload)
  const timestamp = String(Date.now())
  const nonce = randomBytes(16).toString('hex')
  const signature = signHubOpsRequest(secret, timestamp, nonce, body)

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        'x-ja-timestamp': timestamp,
        'x-ja-nonce': nonce,
        'x-ja-signature': signature,
      },
      body,
    })

    const rawJson = await res.json().catch(() => null)
    const parsed = HubOpsResponseSchema.safeParse(rawJson)

    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 404 ? 503 : 502,
        code: 'upstream_error',
        error:
          parsed.success && parsed.data.error
            ? parsed.data.error
            : res.status === 404
              ? 'Endpoint ops internal belum aktif di Customer Hub.'
              : `Customer Hub menolak permintaan ops (HTTP ${res.status}).`,
      }
    }

    if (!parsed.success) {
      return {
        ok: false,
        status: 502,
        code: 'invalid_response',
        error: 'Respons bridge Customer Hub tidak sesuai kontrak.',
      }
    }

    return { ok: true, data: parsed.data }
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'upstream_error',
      error: err instanceof Error ? `Gagal menghubungi Customer Hub: ${err.message}` : 'Gagal menghubungi Customer Hub.',
    }
  }
}
