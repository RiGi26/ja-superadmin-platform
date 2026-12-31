// Pure helpers, HMAC signing, URL allowlist, and Zod schemas for near real-time portal presence.
import { createHmac } from 'node:crypto'
import { z } from 'zod'

export const PRESENCE_HMAC_DOMAIN = 'webzoka.superadmin.presence.v1'
export const DEFAULT_BUSINESS_ORIGIN = 'https://business.webzoka.com'
export const DEFAULT_LEARN_ORIGIN = 'https://learn.webzoka.com'

export const BusinessPresenceItemSchema = z.object({
  company_id: z.string(),
  stock_tenant_id: z.string(),
  active_leases: z.number().int().nonnegative(),
  active_users: z.number().int().nonnegative(),
  online_now: z.boolean(),
  last_lease_at: z.string().nullable(),
  last_audit_at: z.string().nullable(),
  last_seen_at: z.string().nullable(),
})

export const BusinessPresenceResponseSchema = z.object({
  ok: z.literal(true),
  portal: z.literal('stock'),
  window_minutes: z.number().int().positive(),
  checked_at: z.string(),
  items: z.array(BusinessPresenceItemSchema),
})

export const LearnPresenceItemSchema = z.object({
  tenant_id: z.string(),
  tenant_name: z.string().nullable().optional(),
  reservation_id: z.string().nullable(),
  active_links: z.number().int().nonnegative(),
  active_users: z.number().int().nonnegative(),
  recent_events: z.number().int().nonnegative(),
  online_now: z.boolean(),
  last_seen_at: z.string().nullable(),
  last_link_at: z.string().nullable(),
  last_session_at: z.string().nullable(),
  last_activity_at: z.string().nullable(),
})

export const LearnPresenceResponseSchema = z.object({
  ok: z.literal(true),
  portal: z.literal('lms'),
  window_minutes: z.number().int().positive(),
  checked_at: z.string(),
  items: z.array(LearnPresenceItemSchema),
})

export const LmsInstanceMapItemSchema = z.object({
  reservation_id: z.string(),
  company_id: z.string(),
  company_name: z.string().nullable().optional(),
  lifecycle_status: z.string(),
})

export const LmsInstanceMapSchema = z.array(LmsInstanceMapItemSchema)

export type BusinessPresenceItem = z.infer<typeof BusinessPresenceItemSchema>
export type LearnPresenceItem = z.infer<typeof LearnPresenceItemSchema>
export type LmsInstanceMapItem = z.infer<typeof LmsInstanceMapItemSchema>

export interface PortalPresenceStatus {
  ok: boolean
  checkedAt: string
  latencyMs: number
  error: string | null
  code: 'ok' | 'unconfigured' | 'not_deployed' | 'rpc_missing' | 'unreachable' | 'invalid_response'
}

export interface UnifiedCompanyPresence {
  companyId: string | null
  companyName: string | null
  business: {
    onlineNow: boolean
    activeUsers: number
    activeLeases: number
    lastSeenAt: string | null
  } | null
  learn: {
    tenantId: string
    onlineNow: boolean
    activeUsers: number
    activeLinks: number
    recentEvents: number
    lastSeenAt: string | null
  } | null
  onlineAny: boolean
  lastSeenAt: string | null
}

export interface PortalPresenceSnapshot {
  windowMinutes: number
  checkedAt: string
  portals: {
    business: PortalPresenceStatus
    learn: PortalPresenceStatus
  }
  summary: {
    businessOnlineCompanies: number
    businessOnlineUsers: number
    learnOnlineTenants: number
    learnOnlineUsers: number
    totalOnlineCompanies: number
  }
  items: UnifiedCompanyPresence[]
}

export function signPresenceRequest(
  secret: string,
  timestamp: string,
  nonce: string,
  body: string,
): string {
  return createHmac('sha256', secret)
    .update(`${PRESENCE_HMAC_DOMAIN}\n${timestamp}\n${nonce}\n${body}`)
    .digest('hex')
}

export function resolvePortalPresenceSecret(
  portal: 'business' | 'learn',
  env: Record<string, string | undefined> = process.env,
): string {
  if (portal === 'business') {
    return env.STOCK_BILLING_SYNC_SECRET?.trim() || env.BILLING_SYNC_SECRET?.trim() || ''
  }
  return env.LMS_BILLING_SYNC_SECRET?.trim() || env.BILLING_SYNC_SECRET?.trim() || ''
}

export function isEphemeralDemoLearnTenant(
  companyId: string | null,
  tenantName: string | null | undefined,
): boolean {
  if (companyId) return false
  return /^demo(\s|$)/i.test((tenantName ?? '').trim())
}

export function resolvePresenceEndpoint(
  portal: 'business' | 'learn',
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw =
    portal === 'business'
      ? env.STOCK_URL?.trim() || DEFAULT_BUSINESS_ORIGIN
      : env.LMS_URL?.trim() || DEFAULT_LEARN_ORIGIN
  try {
    const parsed = new URL(raw)
    if (parsed.username || parsed.password) return null
    const host = parsed.hostname.toLowerCase()
    const allowedHosts =
      portal === 'business'
        ? new Set(['business.webzoka.com', 'stock.webzoka.com'])
        : new Set(['learn.webzoka.com', 'lms.webzoka.com'])
    const isProd = parsed.protocol === 'https:' && allowedHosts.has(host)
    const isLocal =
      env.NODE_ENV !== 'production' &&
      parsed.protocol === 'http:' &&
      (host === '127.0.0.1' || host === 'localhost')
    if (!isProd && !isLocal) return null
    return `${parsed.origin}/api/internal/presence`
  } catch {
    return null
  }
}

function newestIso(a: string | null | undefined, b: string | null | undefined): string | null {
  const ta = a ? Date.parse(a) : NaN
  const tb = b ? Date.parse(b) : NaN
  if (!Number.isFinite(ta) && !Number.isFinite(tb)) return null
  if (!Number.isFinite(ta)) return b ?? null
  if (!Number.isFinite(tb)) return a ?? null
  return ta >= tb ? a! : b!
}

export function mergePortalPresence(params: {
  windowMinutes: number
  checkedAt: string
  businessStatus: PortalPresenceStatus
  learnStatus: PortalPresenceStatus
  businessItems: BusinessPresenceItem[]
  learnItems: LearnPresenceItem[]
  lmsMap: LmsInstanceMapItem[]
  companyNames?: Record<string, string>
}): PortalPresenceSnapshot {
  const {
    windowMinutes,
    checkedAt,
    businessStatus,
    learnStatus,
    businessItems,
    learnItems,
    lmsMap,
    companyNames = {},
  } = params

  const reservationToCompany = new Map<string, { companyId: string; companyName: string | null }>()
  for (const row of lmsMap) {
    reservationToCompany.set(row.reservation_id, {
      companyId: row.company_id,
      companyName: row.company_name ?? null,
    })
  }

  const byKey = new Map<string, UnifiedCompanyPresence>()

  for (const b of businessItems) {
    const key = `c:${b.company_id}`
    byKey.set(key, {
      companyId: b.company_id,
      companyName: companyNames[b.company_id] ?? null,
      business: {
        onlineNow: b.online_now,
        activeUsers: b.active_users,
        activeLeases: b.active_leases,
        lastSeenAt: b.last_seen_at,
      },
      learn: null,
      onlineAny: b.online_now,
      lastSeenAt: b.last_seen_at,
    })
  }

  const realLearnItems: LearnPresenceItem[] = []

  for (const l of learnItems) {
    const mapped = l.reservation_id ? reservationToCompany.get(l.reservation_id) : undefined
    const companyId = mapped?.companyId ?? null
    if (isEphemeralDemoLearnTenant(companyId, l.tenant_name)) continue
    realLearnItems.push(l)
    const key = companyId ? `c:${companyId}` : `lms:${l.tenant_id}`
    const existing = byKey.get(key)
    const learnData = {
      tenantId: l.tenant_id,
      onlineNow: l.online_now,
      activeUsers: l.active_users,
      activeLinks: l.active_links,
      recentEvents: l.recent_events,
      lastSeenAt: l.last_seen_at,
    }
    if (existing) {
      existing.learn = learnData
      existing.companyName = existing.companyName ?? mapped?.companyName ?? l.tenant_name ?? null
      existing.onlineAny = existing.onlineAny || l.online_now
      existing.lastSeenAt = newestIso(existing.lastSeenAt, l.last_seen_at)
    } else {
      byKey.set(key, {
        companyId,
        companyName: mapped?.companyName ?? (companyId ? companyNames[companyId] ?? null : null) ?? l.tenant_name ?? null,
        business: null,
        learn: learnData,
        onlineAny: l.online_now,
        lastSeenAt: l.last_seen_at,
      })
    }
  }

  const items = Array.from(byKey.values()).sort((a, b) => {
    if (a.onlineAny !== b.onlineAny) return a.onlineAny ? -1 : 1
    const ta = a.lastSeenAt ? Date.parse(a.lastSeenAt) : 0
    const tb = b.lastSeenAt ? Date.parse(b.lastSeenAt) : 0
    return tb - ta
  })

  return {
    windowMinutes,
    checkedAt,
    portals: {
      business: businessStatus,
      learn: learnStatus,
    },
    summary: {
      businessOnlineCompanies: businessItems.filter((i) => i.online_now).length,
      businessOnlineUsers: businessItems.reduce((sum, i) => sum + i.active_users, 0),
      learnOnlineTenants: realLearnItems.filter((i) => i.online_now).length,
      learnOnlineUsers: realLearnItems.reduce(
        (sum, i) => sum + (i.online_now ? Math.max(i.active_users, i.active_links > 0 ? 1 : 0) : 0),
        0,
      ),
      totalOnlineCompanies: items.filter((i) => i.onlineAny).length,
    },
    items,
  }
}

export function formatRelativeActivity(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return 'Belum tercatat'
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts) || !Number.isFinite(nowMs) || nowMs <= 0) return '-'
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return 'Baru saja'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} mnt lalu`
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return `${diffHours} jam lalu`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays} hari lalu`
}
