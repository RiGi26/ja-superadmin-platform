import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import { setCoreE1OperatorActive, upsertCoreE1Operator } from '@/lib/superadmin-e1-read'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const PatchSchema = z.discriminatedUnion('operation', [
  z.object({
    operation: z.literal('set_active'),
    isActive: z.boolean(),
    reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
  }).strict(),
  z.object({
    operation: z.literal('update_role'),
    role: z.enum(['superadmin', 'ops_readonly']),
    label: z.string().trim().min(2).max(100),
    reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
  }).strict(),
])

export async function PATCH(
  request: Request,
  context: { params: Promise<{ subject: string }> },
) {
  const auth = await requireSuperadminApi({
    requireMfa: true,
    requireWriteRole: true,
  })
  if (!auth.ok) return auth.response

  const { subject } = await context.params
  if (!UUID_RE.test(subject)) {
    return NextResponse.json(
      { ok: false, error: 'ID operator tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const raw = await request.json().catch(() => null)
  const parsed = PatchSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const res =
    parsed.data.operation === 'set_active'
      ? await setCoreE1OperatorActive(auth.session.userId, {
          targetSubject: subject,
          isActive: parsed.data.isActive,
          reason: parsed.data.reason,
        })
      : await upsertCoreE1Operator(auth.session.userId, {
          targetSubject: subject,
          role: parsed.data.role,
          label: parsed.data.label,
          reason: parsed.data.reason,
        })

  if (!res.ok) {
    const status = res.missingRpc
      ? 503
      : /SA_E1_LAST_SUPERADMIN/.test(res.error)
        ? 409
        : /SA_E1_OPERATOR_NOT_FOUND/.test(res.error)
          ? 404
          : /SA_E1_TARGET_USER_INVALID|SA_E1_INVALID_INPUT/.test(res.error)
            ? 400
            : /SA_E1_FORBIDDEN|SA_E1_DENIED/.test(res.error)
              ? 403
              : 500
    const friendly = /SA_E1_LAST_SUPERADMIN/.test(res.error)
      ? 'Aksi ditolak: minimal 1 superadmin aktif wajib tersisa.'
      : /SA_E1_OPERATOR_NOT_FOUND/.test(res.error)
        ? 'Operator tidak ditemukan.'
        : /SA_E1_TARGET_USER_INVALID/.test(res.error)
          ? 'Akun Auth Core E1 target tidak valid atau belum terkonfirmasi.'
          : res.missingRpc
            ? 'RPC manajemen operator belum diterapkan di Core E1.'
            : res.error
    return NextResponse.json(
      { ok: false, error: friendly },
      { status, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    { ok: true, operator: res.data },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
