import 'server-only'
import { randomBytes } from 'node:crypto'
import type { z } from 'zod'
import {
  BusinessPresenceResponseSchema,
  LearnPresenceResponseSchema,
  mergePortalPresence,
  resolvePortalPresenceSecret,
  resolvePresenceEndpoint,
  signPresenceRequest,
  type BusinessPresenceItem,
  type LearnPresenceItem,
  type PortalPresenceSnapshot,
  type PortalPresenceStatus,
} from '@/lib/portal-presence-shared'
import {
  isCoreE1Mode,
  readCoreE1Companies,
  readCoreE1LmsInstanceMap,
} from '@/lib/superadmin-e1-read'

export type { PortalPresenceSnapshot, UnifiedCompanyPresence } from '@/lib/portal-presence-shared'

async function fetchPortalPresence<T extends { items: unknown[] }>(
  portal: 'business' | 'learn',
  windowMinutes: number,
  schema: z.ZodType<T>,
): Promise<{ status: PortalPresenceStatus; items: T['items'] }> {
  const started = Date.now()
  const checkedAt = new Date().toISOString()
  const secret = resolvePortalPresenceSecret(portal)
  const endpoint = resolvePresenceEndpoint(portal)

  if (secret.length < 32 || !endpoint) {
    return {
      status: {
        ok: false,
        checkedAt,
        latencyMs: 0,
        code: 'unconfigured',
        error:
          portal === 'business'
            ? 'STOCK_BILLING_SYNC_SECRET / BILLING_SYNC_SECRET atau URL portal belum dikonfigurasi.'
            : 'LMS_BILLING_SYNC_SECRET / BILLING_SYNC_SECRET atau URL portal belum dikonfigurasi.',
      },
      items: [],
    }
  }

  const body = JSON.stringify({ windowMinutes })
  const timestamp = String(Date.now())
  const nonce = randomBytes(16).toString('hex')
  const signature = signPresenceRequest(secret, timestamp, nonce, body)

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
      headers: {
        'Content-Type': 'application/json',
        'x-ja-timestamp': timestamp,
        'x-ja-nonce': nonce,
        'x-ja-signature': signature,
      },
      body,
    })
    const latencyMs = Date.now() - started

    if (res.status === 404 || res.status === 405) {
      await res.body?.cancel().catch(() => {})
      return {
        status: {
          ok: false,
          checkedAt,
          latencyMs,
          code: 'not_deployed',
          error: 'Endpoint /api/internal/presence belum dirilis di portal ini.',
        },
        items: [],
      }
    }

    const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) {
      const errCode = typeof raw?.error === 'string' ? raw.error : ''
      return {
        status: {
          ok: false,
          checkedAt,
          latencyMs,
          code: errCode === 'presence_rpc_missing' ? 'rpc_missing' : 'unreachable',
          error:
            errCode === 'presence_rpc_missing'
              ? 'Migrasi RPC presence belum diterapkan di DB portal.'
              : res.status === 401
                ? 'Signature HMAC ditolak portal (cek kecocokan secret HMAC portal).'
                : `Portal mengembalikan HTTP ${res.status}.`,
        },
        items: [],
      }
    }

    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      return {
        status: {
          ok: false,
          checkedAt,
          latencyMs,
          code: 'invalid_response',
          error: 'Format respons presence tidak sesuai kontrak.',
        },
        items: [],
      }
    }

    return {
      status: {
        ok: true,
        checkedAt,
        latencyMs,
        code: 'ok',
        error: null,
      },
      items: parsed.data.items,
    }
  } catch (err) {
    return {
      status: {
        ok: false,
        checkedAt,
        latencyMs: Date.now() - started,
        code: 'unreachable',
        error:
          err instanceof Error && err.name === 'TimeoutError'
            ? 'Timeout (4,5 dtk)'
            : 'Portal tidak terjangkau',
      },
      items: [],
    }
  }
}

export async function readPortalPresenceSnapshot(
  actorId: string,
  windowMinutes = 5,
): Promise<PortalPresenceSnapshot> {
  const safeWindow = Math.min(Math.max(Math.round(windowMinutes), 1), 60)
  const checkedAt = new Date().toISOString()

  const [bizRes, lmsRes, mapRes, companiesRes] = await Promise.all([
    fetchPortalPresence('business', safeWindow, BusinessPresenceResponseSchema),
    fetchPortalPresence('learn', safeWindow, LearnPresenceResponseSchema),
    isCoreE1Mode() ? readCoreE1LmsInstanceMap(actorId) : Promise.resolve({ ok: false as const, error: 'legacy', missingRpc: true }),
    isCoreE1Mode() ? readCoreE1Companies(actorId, { page: 1, pageSize: 100 }) : Promise.resolve({ ok: false as const, error: 'legacy', missingRpc: true }),
  ])

  const companyNames: Record<string, string> = {}
  if (companiesRes.ok) {
    for (const c of companiesRes.data.items) {
      companyNames[c.company_id] = c.display_name
    }
  }

  return mergePortalPresence({
    windowMinutes: safeWindow,
    checkedAt,
    businessStatus: bizRes.status,
    learnStatus: lmsRes.status,
    businessItems: bizRes.items as BusinessPresenceItem[],
    learnItems: lmsRes.items as LearnPresenceItem[],
    lmsMap: mapRes.ok ? mapRes.data : [],
    companyNames,
  })
}
