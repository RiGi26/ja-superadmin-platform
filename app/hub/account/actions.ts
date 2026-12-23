'use server'

import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { clearHubSessionCookies } from '@/lib/hub-session'
import { publicHubHref } from '@/lib/hub-navigation'
import { emitStockAuthorityEvent } from '@/lib/stock-authority-delivery'

export async function logoutHubAccount() {
  try {
    const db = await createClient()
    try {
      const { data: claimsData } = await db.auth.getClaims()
      const sub = claimsData?.claims?.sub
      const sessionId = claimsData?.claims?.session_id
      if (typeof sub === 'string' && typeof sessionId === 'string') {
        after(() => emitStockAuthorityEvent({ eventType: 'session_revoked', coreSubject: sub, coreSessionId: sessionId }))
      }
    } catch { /* Push revocation must not prevent local logout. */ }
    await db.auth.signOut({ scope: 'local' })
  } catch { /* Provider availability must not prevent local logout. */ }
  await clearHubSessionCookies()
  redirect(publicHubHref('/hub/login', (await headers()).get('host')))
}
