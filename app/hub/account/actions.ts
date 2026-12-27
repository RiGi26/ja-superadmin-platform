'use server'

import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { clearHubSessionCookies } from '@/lib/hub-session'
import { publicHubHref } from '@/lib/hub-navigation'
import { emitStockAuthorityEvent } from '@/lib/stock-authority-delivery'
import { cancelStockDowngrade, scheduleStockDowngrade, STOCK_BASIC_PLAN_ID } from '@/lib/stock-self-payment'

function safeReturnView(value: unknown): 'products' | 'billing' {
  return value === 'billing' ? 'billing' : 'products'
}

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

export async function scheduleStockDowngradeAction(form: FormData): Promise<never> {
  const host = (await headers()).get('host')
  const view = safeReturnView(form.get('returnView'))
  const company = form.get('company')
  const plan = form.get('plan') ?? STOCK_BASIC_PLAN_ID
  const result = await scheduleStockDowngrade({ company, plan })
  redirect(publicHubHref(`/hub/account?view=${view}&planChange=${result.status}`, host))
}

export async function cancelStockDowngradeAction(form: FormData): Promise<never> {
  const host = (await headers()).get('host')
  const view = safeReturnView(form.get('returnView'))
  const company = form.get('company')
  const result = await cancelStockDowngrade({ company })
  redirect(publicHubHref(`/hub/account?view=${view}&planChange=${result.status}`, host))
}
