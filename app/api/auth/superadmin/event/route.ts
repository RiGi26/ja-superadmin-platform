import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperadminApi } from '@/lib/auth'
import { isCoreE1Mode, recordCoreE1Audit } from '@/lib/superadmin-e1-read'

const AuthEventSchema = z.object({
  event: z.enum(['login_ok', 'logout', 'mfa_enrolled', 'mfa_verified']),
}).strict()

const EVENT_REASONS: Record<z.infer<typeof AuthEventSchema>['event'], string> = {
  login_ok: 'Login operator superadmin berhasil',
  logout: 'Logout operator superadmin',
  mfa_enrolled: 'Faktor TOTP MFA didaftarkan operator',
  mfa_verified: 'Verifikasi MFA TOTP (AAL2) berhasil',
}

/**
 * POST /api/auth/superadmin/event
 * Records non-PII operator authentication lifecycle events into Core E1 audit_logs.
 * Allowed at AAL1 because login_ok / mfa_enrolled happen before AAL2 is achieved.
 */
export async function POST(request: Request) {
  const auth = await requireSuperadminApi({ requireMfa: false })
  if (!auth.ok) return auth.response

  const raw = await request.json().catch(() => null)
  const parsed = AuthEventSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Event tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  if (!isCoreE1Mode()) {
    return NextResponse.json(
      { ok: true, skipped: true },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const res = await recordCoreE1Audit({
    actorId: auth.session.userId,
    action: `auth_${parsed.data.event}`,
    targetType: 'operator_session',
    targetId: auth.session.userId,
    reason: EVENT_REASONS[parsed.data.event],
    outcome: 'ok',
    metadata: {
      aal: auth.session.aal,
      mfa_verified: auth.session.mfaVerified,
    },
  })

  if (!res.ok) {
    // Non-blocking for login/logout so operators never get locked out by transient audit issues.
    return NextResponse.json(
      { ok: false, skipped: true },
      { status: 202, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    { ok: true, auditId: res.id },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
