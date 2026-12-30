import { NextResponse } from 'next/server'
import { requireSuperadminApi } from '@/lib/auth'
import { readPortalPresenceSnapshot } from '@/lib/portal-presence'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await requireSuperadminApi()
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const rawWindow = parseInt(url.searchParams.get('window') ?? '5', 10)
  const windowMinutes = Number.isFinite(rawWindow) ? Math.min(Math.max(rawWindow, 1), 60) : 5
  const companyId = (url.searchParams.get('companyId') ?? '').trim()

  const snapshot = await readPortalPresenceSnapshot(auth.session.userId, windowMinutes)

  if (companyId) {
    const matched = snapshot.items.find((i) => i.companyId === companyId) ?? null
    return NextResponse.json(
      {
        ok: true,
        windowMinutes: snapshot.windowMinutes,
        checkedAt: snapshot.checkedAt,
        portals: snapshot.portals,
        item: matched,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    { ok: true, ...snapshot },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
