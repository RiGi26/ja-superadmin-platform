import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import { readCoreE1CompanyDetail, recordCoreE1Audit } from '@/lib/superadmin-e1-read'
import { callHubOpsBridge } from '@/lib/superadmin-hub-bridge'

const BodySchema = z.object({
  tenantId: z.string().uuid().optional(),
  companyId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
}).strict().refine((data) => Boolean(data.tenantId || data.companyId), {
  message: 'tenantId atau companyId wajib diisi.',
})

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

  const { companyId, invoiceId, reason } = parsed.data
  let tenantId = parsed.data.tenantId

  if (!tenantId && companyId) {
    const detail = await readCoreE1CompanyDetail(auth.session.userId, companyId)
    if (!detail.ok) {
      return NextResponse.json(
        { ok: false, error: detail.error },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    tenantId = detail.data?.business?.core_tenant_id
    if (!tenantId) {
      return NextResponse.json(
        { ok: false, error: 'Akun Business (core_tenant_id) untuk company ini tidak ditemukan.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      )
    }
  }

  const targetId = invoiceId ?? companyId ?? tenantId!
  const bridge = await callHubOpsBridge({
    action: 'retry_stock_activation',
    tenantId: tenantId!,
    ...(invoiceId ? { invoiceId } : {}),
  })

  if (!bridge.ok) {
    await recordCoreE1Audit({
      actorId: auth.session.userId,
      action: 'retry_stock_activation',
      targetType: invoiceId ? 'invoice' : 'tenant',
      targetId,
      reason,
      outcome: 'failed',
      metadata: { code: bridge.code, status: bridge.status },
    })
    return NextResponse.json(
      { ok: false, error: bridge.error },
      { status: bridge.status, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const deliveryStatus = bridge.data.status ?? bridge.data.activation ?? 'unknown'
  const outcome = deliveryStatus === 'active'
    ? 'ok'
    : deliveryStatus === 'not_applicable' || deliveryStatus === 'closed'
      ? 'noop'
      : 'failed'

  await recordCoreE1Audit({
    actorId: auth.session.userId,
    action: 'retry_stock_activation',
    targetType: invoiceId ? 'invoice' : 'tenant',
    targetId,
    reason,
    outcome,
    metadata: { delivery_status: deliveryStatus, tenant_id: tenantId },
  })

  return NextResponse.json(
    { ok: true, status: deliveryStatus, outcome },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
