import { isMfaEnforced, requireSuperadminPage } from '@/lib/auth'
import { sanitizeNextPath } from '@/lib/superadmin'
import { MfaFlowClient } from '@/components/auth/MfaFlowClient'

export const dynamic = 'force-dynamic'

export default async function MfaPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  // Always allow AAL1 here so operators can enroll/verify TOTP without lockout.
  const session = await requireSuperadminPage({ requireMfa: false })
  const params = await searchParams
  const nextPath = sanitizeNextPath(params.next)

  return (
    <MfaFlowClient
      email={session.email}
      nextPath={nextPath}
      mfaEnforced={isMfaEnforced()}
    />
  )
}
