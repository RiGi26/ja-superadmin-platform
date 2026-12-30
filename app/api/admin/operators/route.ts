import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import {
  isCoreE1Mode,
  readCoreE1OperatorsV2,
  upsertCoreE1Operator,
} from '@/lib/superadmin-e1-read'

export const dynamic = 'force-dynamic'

const UpsertSchema = z.object({
  targetSubject: z.string().uuid(),
  role: z.enum(['superadmin', 'ops_readonly']),
  label: z.string().trim().min(2, 'Label 2-100 karakter.').max(100),
  reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
}).strict()

export async function GET() {
  const auth = await requireSuperadminApi()
  if (!auth.ok) return auth.response

  if (!isCoreE1Mode()) {
    return NextResponse.json(
      { ok: true, items: [], mode: 'legacy' },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const res = await readCoreE1OperatorsV2(auth.session.userId)
  if (!res.ok) {
    return NextResponse.json(
      { ok: false, error: res.error, missingRpc: res.missingRpc },
      { status: res.missingRpc ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    { ok: true, items: res.data },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function POST(request: Request) {
  const auth = await requireSuperadminApi({
    requireMfa: true,
    requireWriteRole: true,
  })
  if (!auth.ok) return auth.response

  const raw = await request.json().catch(() => null)
  const parsed = UpsertSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Input tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const res = await upsertCoreE1Operator(auth.session.userId, parsed.data)
  if (!res.ok) {
    const status = res.missingRpc
      ? 503
      : /SA_E1_LAST_SUPERADMIN/.test(res.error)
        ? 409
        : /SA_E1_TARGET_USER_INVALID|SA_E1_INVALID_INPUT/.test(res.error)
          ? 400
          : /SA_E1_FORBIDDEN|SA_E1_DENIED/.test(res.error)
            ? 403
            : 500
    const friendly = /SA_E1_LAST_SUPERADMIN/.test(res.error)
      ? 'Tidak dapat menurunkan role superadmin aktif terakhir.'
      : /SA_E1_TARGET_USER_INVALID/.test(res.error)
        ? 'Akun target belum terkonfirmasi, dibanned, atau tidak valid di Auth Core E1.'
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
