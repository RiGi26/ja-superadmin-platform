import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { STOCK_E1_APP_ORIGIN } from '@/lib/e1-realm'
import { isActiveStockUuid } from '@/lib/stock-active-protocol'
import {
  stockAuthorityPushEnabled,
  parseStockAuthorityEvent,
  parseStockAuthorityReceipt,
  type StockAuthorityEvent,
  type StockAuthorityEventType,
} from '@/lib/stock-authority-protocol'
import {
  readStockAuthorityBody,
  signStockAuthority,
  verifyStockAuthority,
} from '@/lib/stock-authority-signature'

export type StockAuthorityEmitInput = {
  eventType: StockAuthorityEventType
  companyId?: string | null
  instanceId?: string | null
  membershipId?: string | null
  coreSubject?: string | null
  coreSessionId?: string | null
  minRevision?: number | null
}

/** Persist an immutable authority revocation event in Core E1 and attempt immediate
 * signed push delivery to Stock E1. Pending events are retried by the lifecycle cron.
 */
export async function emitStockAuthorityEvent(
  input: StockAuthorityEmitInput,
): Promise<'closed' | 'pending' | 'acknowledged'> {
  if (!stockAuthorityPushEnabled()) return 'closed'
  try {
    const event: StockAuthorityEvent = parseStockAuthorityEvent({
      kind: 'stock_authority_event_v1',
      eventId: randomUUID(),
      eventType: input.eventType,
      companyId: input.companyId ?? null,
      instanceId: input.instanceId ?? null,
      membershipId: input.membershipId ?? null,
      coreSubject: input.coreSubject ?? null,
      coreSessionId: input.coreSessionId ?? null,
      minRevision: input.minRevision ?? null,
      occurredAt: new Date().toISOString(),
    })
    const db = createAdminClient()
    const enqueued = await db
      .rpc('core_stock_authority_enqueue', { p_payload: event })
      .abortSignal(AbortSignal.timeout(2500))
    if (enqueued.error || enqueued.data !== event.eventId) return 'pending'
    return await deliverStockAuthorityEvent(event.eventId)
  } catch {
    return 'pending'
  }
}

export async function emitStockAuthorityEventForTenant(
  coreTenantId: string,
  eventType: 'company_suspended' | 'company_cancelled' | 'plan_changed' | 'company_updated',
): Promise<'closed' | 'skipped' | 'pending' | 'acknowledged'> {
  if (!stockAuthorityPushEnabled()) return 'closed'
  if (!isActiveStockUuid(coreTenantId)) return 'skipped'
  try {
    const eventId = randomUUID()
    const enqueued = await createAdminClient()
      .rpc('core_stock_authority_enqueue_for_tenant', {
        p_event_id: eventId,
        p_core_tenant_id: coreTenantId,
        p_event_type: eventType,
      })
      .abortSignal(AbortSignal.timeout(2500))
    if (enqueued.error) return 'pending'
    if (enqueued.data === null) return 'skipped'
    return await deliverStockAuthorityEvent(eventId)
  } catch {
    return 'pending'
  }
}

export async function deliverStockAuthorityEvent(
  eventId: string,
): Promise<'closed' | 'pending' | 'acknowledged'> {
  if (!stockAuthorityPushEnabled()) return 'closed'
  const secret = process.env.BILLING_SYNC_SECRET
  if (!secret || secret.length < 32 || !isActiveStockUuid(eventId)) return 'pending'
  try {
    const db = createAdminClient()
    const read = await db
      .rpc('core_stock_authority_delivery', { p_event: eventId })
      .abortSignal(AbortSignal.timeout(2500))
    if (read.error || read.data === null) return 'pending'
    const event = parseStockAuthorityEvent(read.data)
    if (event.eventId !== eventId) return 'pending'
    const body = JSON.stringify(event)
    const nonce = randomBytes(16).toString('hex')
    const timestamp = String(Date.now())
    const response = await fetch(`${STOCK_E1_APP_ORIGIN}/api/auth/revocation`, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        'x-ja-timestamp': timestamp,
        'x-ja-nonce': nonce,
        'x-ja-signature': signStockAuthority(secret, 'request', timestamp, nonce, body),
      },
      body,
    })
    if (response.status !== 200 || response.redirected || response.headers.get('x-ja-nonce') !== nonce) {
      await response.body?.cancel().catch(() => {})
      return 'pending'
    }
    const raw = await readStockAuthorityBody(response)
    if (raw === null || !verifyStockAuthority(
      secret,
      'ack',
      response.headers.get('x-ja-timestamp'),
      nonce,
      response.headers.get('x-ja-signature'),
      raw,
    )) return 'pending'
    const ack = await db
      .rpc('core_stock_authority_ack', {
        p_event: eventId,
        p_receipt: parseStockAuthorityReceipt(JSON.parse(raw), event),
      })
      .abortSignal(AbortSignal.timeout(2500))
    return !ack.error && ack.data === true ? 'acknowledged' : 'pending'
  } catch {
    return 'pending'
  }
}

/** Retry unacknowledged revocation pushes during the lifecycle cron. */
export async function reconcileStockAuthorityEvents(): Promise<void> {
  if (!stockAuthorityPushEnabled()) return
  try {
    const result = await createAdminClient()
      .rpc('core_stock_authority_pending')
      .abortSignal(AbortSignal.timeout(2500))
    if (result.error || !Array.isArray(result.data) || result.data.length > 20 || !result.data.every(isActiveStockUuid)) return
    for (let index = 0; index < result.data.length; index += 5) {
      await Promise.all(result.data.slice(index, index + 5).map(deliverStockAuthorityEvent))
    }
  } catch { /* Retained outbox rows remain eligible for the next cron cycle. */ }
}
