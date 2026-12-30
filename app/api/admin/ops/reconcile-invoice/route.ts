import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import { recordCoreE1Audit } from '@/lib/superadmin-e1-read'
import { callHubOpsBridge, normalizeDuitkuStockOrderRef } from '@/lib/superadmin-hub-bridge'

const BodySchema = z.object({
  orderRef: z.string().trim().min(5).max(80),
  invoiceId: z.string().uuid().optional(),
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

  const normalizedOrder = normalizeDuitkuStockOrderRef(parsed.data.orderRef)
  if (!normalizedOrder) {
    return NextResponse.json(
      { ok: false, error: 'Format order_ref Duitku Business tidak valid (harus WZ08-SUB-YYYY-XXXXXXXX-MON).' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const targetId = parsed.data.invoiceId ?? normalizedOrder
  const bridge = await callHubOpsBridge({
    action: 'reconcile_duitku_invoice',
    orderRef: normalizedOrder,
  })

  if (!bridge.ok) {
    await recordCoreE1Audit({
      actorId: auth.session.userId,
      action: 'reconcile_duitku_invoice',
      targetType: 'invoice',
      targetId,
      reason: parsed.data.reason,
      outcome: 'failed',
      metadata: { order_ref: normalizedOrder, code: bridge.code, status: bridge.status },
    })
    return NextResponse.json(
      { ok: false, error: bridge.error },
      { status: bridge.status, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const outcome = bridge.data.paid
    ? 'ok'
    : bridge.data.pending
      ? 'noop'
      : 'noop'

  await recordCoreE1Audit({
    actorId: auth.session.userId,
    action: 'reconcile_duitku_invoice',
    targetType: 'invoice',
    targetId,
    reason: parsed.data.reason,
    outcome,
    metadata: {
      order_ref: normalizedOrder,
      paid: Boolean(bridge.data.paid),
      pending: Boolean(bridge.data.pending),
      activation: bridge.data.activation ?? null,
    },
  })

  return NextResponse.json(
    {
      ok: true,
      orderRef: normalizedOrder,
      paid: Boolean(bridge.data.paid),
      pending: Boolean(bridge.data.pending),
      activation: bridge.data.activation ?? null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
