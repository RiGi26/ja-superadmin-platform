import { NextResponse } from 'next/server'
import { requireSuperadminApi } from '@/lib/auth'
import { probeEcosystemHealth } from '@/lib/ecosystem-health'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireSuperadminApi()
  if (!auth.ok) return auth.response

  const services = await probeEcosystemHealth()
  return NextResponse.json(
    {
      ok: true,
      checkedAt: new Date().toISOString(),
      services,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
