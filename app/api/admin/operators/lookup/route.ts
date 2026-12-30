import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import { findCoreE1AuthUserByEmail } from '@/lib/superadmin-e1-read'

export const dynamic = 'force-dynamic'

const EmailSchema = z.string().trim().email().max(254)

export async function GET(request: Request) {
  const auth = await requireSuperadminApi({
    requireMfa: true,
    requireWriteRole: true,
  })
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const parsed = EmailSchema.safeParse(url.searchParams.get('email') ?? '')
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Format email tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const res = await findCoreE1AuthUserByEmail(auth.session.userId, parsed.data)
  if (!res.ok) {
    return NextResponse.json(
      { ok: false, error: res.missingRpc ? 'RPC lookup operator belum diterapkan di Core E1.' : res.error },
      { status: res.missingRpc ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  if (!res.data) {
    return NextResponse.json(
      { ok: false, error: 'Email belum terdaftar di Supabase Auth Core E1.' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    { ok: true, user: res.data },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
