import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import { recordCoreE1Audit } from '@/lib/superadmin-e1-read'
import { callHubOpsBridge } from '@/lib/superadmin-hub-bridge'

const BodySchema = z.object({
  eventId: z.string().uuid(),
  reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
}).strict()

export async function POST(request: Request) {
  const auth = await requireSuperadminApi({
    requireMfa: true,
    requireWriteRole: true,
  })
  if (!auth.ok) return auth.response

  const raw = await request.json().catch(() => null)
  const parsed = BodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const { eventId, reason } = parsed.data
  const bridge = await callHubOpsBridge({
    action: 'retry_authority_event',
    eventId,
  })

  if (!bridge.ok) {
    await recordCoreE1Audit({
      actorId: auth.session.userId,
      action: 'retry_authority_event',
      targetType: 'authority_outbox',
      targetId: eventId,
      reason,
      outcome: 'failed',
      metadata: { code: bridge.code, status: bridge.status },
    })
    return NextResponse.json(
      { ok: false, error: bridge.error },
      { status: bridge.status, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const status = bridge.data.status ?? 'unknown'
  const outcome = status === 'acknowledged' ? 'ok' : status === 'closed' ? 'noop' : 'failed'

  await recordCoreE1Audit({
    actorId: auth.session.userId,
    action: 'retry_authority_event',
    targetType: 'authority_outbox',
    targetId: eventId,
    reason,
    outcome,
    metadata: { delivery_status: status },
  })

  return NextResponse.json(
    { ok: true, status, outcome },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
