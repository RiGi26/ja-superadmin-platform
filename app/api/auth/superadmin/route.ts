import { NextResponse } from 'next/server'
import { getSuperadminSession } from '@/lib/auth'

/**
 * GET /api/auth/superadmin — server-side check used after login.
 * Never returns internal details or secrets; always no-store.
 */
export async function GET() {
  const result = await getSuperadminSession()
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, reason: result.reason, mfaVerified: false },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    {
      ok: true,
      role: result.session.role,
      aal: result.session.aal,
      mfaVerified: result.session.mfaVerified,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
