import 'server-only'
import { z } from 'zod'
import { verifyNativeAccount } from '@/lib/core-registry-native'
import { CORE_E1_ORIGIN } from '@/lib/e1-realm'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'
import { isSuperadminEmail } from '@/lib/superadmin'
import type { createClient } from '@/lib/supabase/server'

const customerClaims = z.object({
  iss: z.literal(CORE_E1_ORIGIN + '/auth/v1'),
  aud: z.literal('authenticated'), role: z.literal('authenticated'),
  sub: z.uuid(), session_id: z.uuid(), client_id: z.null().optional(), user_role: z.string().optional(),
  iat: z.number().int().positive(), exp: z.number().int().positive(), nbf: z.number().int().optional(),
})

export async function verifyManagedStockCustomer(client: Awaited<ReturnType<typeof createClient>>) {
  if (!managedSandboxEnabled()) throw new Error('STOCK_SANDBOX_CLOSED')
  const start = Date.now()
  const initial = await client.auth.getSession()
  const token = initial.data.session?.access_token
  if (initial.error || !token || token.length > 8192 || /[\s,]/.test(token)) throw new Error('AUTH_REQUIRED')
  const [identity, proof, live] = await Promise.all([
    client.auth.getUser(token),
    client.auth.getClaims(token),
    client.rpc('core_v2_stock_google_session').setHeader('Authorization', 'Bearer ' + token)
      .abortSignal(AbortSignal.timeout(2500)),
  ])
  if (identity.error || proof.error) throw new Error('AUTH_REQUIRED')
  const claims = customerClaims.parse(proof.data?.claims)
  const user = verifyNativeAccount(identity.data.user, claims.sub)
  const now = Date.now() / 1000
  if (claims.user_role === 'superadmin' || isSuperadminEmail(user.email) || claims.iat > now ||
      claims.iat >= claims.exp || claims.exp <= now || (claims.nbf !== undefined && claims.nbf > now)) {
    throw new Error('STOCK_CUSTOMER_REQUIRED')
  }
  const final = await client.auth.getSession()
  const until = Math.min(start + 30_000, claims.exp * 1000)
  if (live.error || live.data !== true || final.error || final.data.session?.access_token !== token || until <= Date.now()) {
    throw new Error('AUTH_CHANGED')
  }
  return Object.freeze({ subject: user.id, session: claims.session_id, customer: true, until: new Date(until).toISOString() })
}
