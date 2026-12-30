import 'server-only'

import { redirect } from 'next/navigation'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isSuperadminEmail } from '@/lib/superadmin'

export { isSuperadminEmail }

export type SuperadminRole = 'superadmin' | 'ops_readonly'

export interface SuperadminSession {
  userId: string
  email: string
  role: SuperadminRole
  aal: string
  mfaVerified: boolean
  operatorVerified: boolean
}

export type SuperadminAuthResult =
  | { ok: true; session: SuperadminSession }
  | {
      ok: false
      reason: 'unauthenticated' | 'forbidden' | 'mfa_required'
      userId?: string
      email?: string
      aal?: string
    }

type LiveAuthUser = {
  id?: string
  email?: string | null
  email_confirmed_at?: string | null
  is_anonymous?: boolean
  deleted_at?: string | null
  banned_until?: string | null
}

function isLiveConfirmedUser(
  user: LiveAuthUser | null | undefined,
): user is LiveAuthUser & { id: string; email: string } {
  if (!user?.id || !user.email) return false
  if (user.is_anonymous === true) return false
  if (!user.email_confirmed_at) return false
  if (user.deleted_at) return false
  if (user.banned_until && Date.parse(user.banned_until) > Date.now()) return false
  return true
}

export function isMfaEnforced(): boolean {
  return process.env.SUPERADMIN_REQUIRE_MFA === 'true'
}

export function isOperatorTableEnforced(): boolean {
  return process.env.SUPERADMIN_OPERATOR_TABLE_ENFORCED === 'true'
}

/**
 * Defense-in-depth server verification for Superadmin sessions:
 * 1. Live auth.getUser() (not cookie-only claims) + confirmed, non-anonymous, not banned.
 * 2. Allowlist check (JWT user_role === 'superadmin' OR email in SUPERADMIN_EMAIL/SUPERADMIN_EMAILS).
 * 3. Optional Core E1 dual-key check via sa_e1_verify_operator when SUPERADMIN_OPERATOR_TABLE_ENFORCED=true.
 * 4. MFA Assurance Level (aal2) check when requireMfa=true or SUPERADMIN_REQUIRE_MFA=true.
 */
export async function getSuperadminSession(options?: {
  requireMfa?: boolean
}): Promise<SuperadminAuthResult> {
  try {
    const supabase = await createClient()
    const [userRes, claimsRes] = await Promise.all([
      supabase.auth.getUser(),
      supabase.auth.getClaims(),
    ])

    const user = userRes.data?.user as LiveAuthUser | null
    if (userRes.error || !isLiveConfirmedUser(user)) {
      return { ok: false, reason: 'unauthenticated' }
    }

    const claims = claimsRes.data?.claims
    if (claimsRes.error || !claims?.sub || claims.sub !== user.id) {
      return { ok: false, reason: 'unauthenticated' }
    }

    const claimRole = typeof claims.user_role === 'string' ? claims.user_role : null
    const envAllowed = claimRole === 'superadmin' || isSuperadminEmail(user.email)
    if (!envAllowed) {
      return { ok: false, reason: 'forbidden', userId: user.id, email: user.email }
    }

    let role: SuperadminRole = 'superadmin'
    let operatorVerified = false

    if (isOperatorTableEnforced()) {
      const admin = createAdminClient()
      const opRes = await admin.rpc('sa_e1_verify_operator', { p_subject: user.id })
      const opData = opRes.data as { allowed?: boolean; role?: string | null } | null
      if (opRes.error || !opData?.allowed) {
        return { ok: false, reason: 'forbidden', userId: user.id, email: user.email }
      }
      role = opData.role === 'ops_readonly' ? 'ops_readonly' : 'superadmin'
      operatorVerified = true
    }

    let aal = 'aal1'
    let mfaVerified = false
    try {
      const mfaRes = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (!mfaRes.error && mfaRes.data?.currentLevel) {
        aal = mfaRes.data.currentLevel
        mfaVerified = aal === 'aal2'
      }
    } catch {
      aal = 'aal1'
      mfaVerified = false
    }

    const mustHaveMfa = options?.requireMfa ?? isMfaEnforced()
    if (mustHaveMfa && !mfaVerified) {
      return { ok: false, reason: 'mfa_required', userId: user.id, email: user.email, aal }
    }

    return {
      ok: true,
      session: {
        userId: user.id,
        email: user.email,
        role,
        aal,
        mfaVerified,
        operatorVerified,
      },
    }
  } catch {
    return { ok: false, reason: 'unauthenticated' }
  }
}

export async function verifySuperadmin(options?: { requireMfa?: boolean }): Promise<boolean> {
  const result = await getSuperadminSession(options)
  return result.ok
}

export async function requireSuperadminPage(options?: {
  requireMfa?: boolean
  nextPath?: string
}): Promise<SuperadminSession> {
  const result = await getSuperadminSession(options)
  if (!result.ok) {
    if (result.reason === 'unauthenticated') {
      redirect('/login')
    }
    if (result.reason === 'mfa_required') {
      const qs = options?.nextPath ? `?next=${encodeURIComponent(options.nextPath)}` : ''
      redirect(`/mfa${qs}`)
    }
    redirect('/unauthorized')
  }
  return result.session
}

export async function requireSuperadminApi(options?: {
  requireMfa?: boolean
  requireWriteRole?: boolean
}): Promise<
  | { ok: true; session: SuperadminSession }
  | { ok: false; response: NextResponse }
> {
  const result = await getSuperadminSession({ requireMfa: options?.requireMfa })
  if (!result.ok) {
    const status = result.reason === 'unauthenticated' ? 401 : 403
    const error =
      result.reason === 'unauthenticated'
        ? 'Unauthorized'
        : result.reason === 'mfa_required'
          ? 'MFA_REQUIRED'
          : 'Forbidden'
    return {
      ok: false,
      response: NextResponse.json(
        { error },
        { status, headers: { 'Cache-Control': 'no-store' } },
      ),
    }
  }

  if (options?.requireWriteRole && result.session.role !== 'superadmin') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Forbidden' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      ),
    }
  }

  return { ok: true, session: result.session }
}
