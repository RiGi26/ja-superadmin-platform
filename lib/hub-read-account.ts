import 'server-only'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeAccount } from '@/lib/core-registry-native'
import { CORE_E1_ORIGIN } from '@/lib/e1-realm'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'
import { STOCK_PAID_BILLING_RUNTIME_ENABLED } from '@/lib/stock-purchase-policy'
import { isSuperadminEmail } from '@/lib/superadmin'
import { getHubAccount, type HubAccount } from '@/lib/hub-account'
import { readOwnedHubWorkspace, type HubOwnedWorkspace } from '@/lib/hub-owned-workspace'
import { readStockBillingAccount, stockBillingWorkspace, type StockBillingAccount } from '@/lib/stock-self-payment'
import { hostedBasicEnabled } from '@/lib/wz05-hosted'
import { readCatalogPlans } from '@/lib/plan-catalog-server'
import { approvedOffer } from '@/lib/plan-catalog'
import type { AccountHubView } from '@/app/hub/_components/AccountHub'

const customerClaims = z.object({
  iss: z.literal(CORE_E1_ORIGIN + '/auth/v1'),
  aud: z.literal('authenticated'), role: z.literal('authenticated'),
  sub: z.uuid(), session_id: z.uuid(), client_id: z.null().optional(), user_role: z.string().optional(),
  iat: z.number().int().positive(), exp: z.number().int().positive(), nbf: z.number().int().optional(),
})

export type HubAccountPageData = {
  account: HubAccount & { googleLinkAllowed?: boolean }
  billing: StockBillingAccount | null
  lms: string | null
}

/**
 * Single-request loader for the Customer Hub account page render only.
 * Deduplicates live Auth and session RPC calls across account, billing, and LMS
 * checks in two parallel waves without weakening verification or caching across
 * requests. Mutations and downloads continue using their own double-checked APIs.
 */
export async function readHubAccountPageData(view: AccountHubView): Promise<HubAccountPageData> {
  if (!managedSandboxEnabled() || !STOCK_PAID_BILLING_RUNTIME_ENABLED) {
    const [account, billing, lms] = await Promise.all([
      getHubAccount(),
      view === 'support' ? Promise.resolve(null) : readStockBillingAccount(),
      view === 'systems' ? import('@/lib/lms-pilot-owner').then(m => m.pilotCard()) : Promise.resolve(null),
    ])
    return { account, billing, lms }
  }

  const db = await createClient()
  const start = Date.now()
  const initial = await db.auth.getSession()
  const token = initial.data.session?.access_token
  if (initial.error || !token || token.length > 8192 || /[\s,]/.test(token)) {
    redirect('/hub/login')
  }

  const checkBilling = view !== 'support'
  const checkPilot =
    view === 'systems' &&
    process.env.BILLING_SANDBOX_UAT_ENABLED === 'true' &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === CORE_E1_ORIGIN

  // Wave 1: verify live identity, JWT claims, and live DB session markers in parallel.
  const [identity, proof, googleLive, registryLive] = await Promise.all([
    db.auth.getUser(token).catch(() => ({ data: { user: null }, error: true as const })),
    db.auth.getClaims(token).catch(() => ({ data: null, error: true as const })),
    checkBilling
      ? db.rpc('core_v2_stock_google_session')
          .setHeader('Authorization', 'Bearer ' + token)
          .abortSignal(AbortSignal.timeout(2500))
      : Promise.resolve(null),
    checkPilot
      ? db.rpc('core_registry_session_is_live')
          .setHeader('Authorization', 'Bearer ' + token)
          .abortSignal(AbortSignal.timeout(2500))
      : Promise.resolve(null),
  ])

  const user = identity.data?.user
  if (identity.error || !user?.id || !user.email || !user.email_confirmed_at || user.is_anonymous === true) {
    redirect('/hub/login')
  }

  let actor: { subject: string; session: string; until: string } | null = null
  if (!proof.error && proof.data?.claims) {
    const parsedClaims = customerClaims.safeParse(proof.data.claims)
    if (parsedClaims.success) {
      const claims = parsedClaims.data
      const now = Date.now() / 1000
      try {
        const verified = verifyNativeAccount(user, claims.sub)
        const untilMs = Math.min(start + 30_000, claims.exp * 1000)
        if (
          claims.user_role !== 'superadmin' &&
          !isSuperadminEmail(verified.email) &&
          claims.iat <= now &&
          claims.iat < claims.exp &&
          claims.exp > now &&
          (claims.nbf === undefined || claims.nbf <= now) &&
          untilMs > Date.now()
        ) {
          actor = {
            subject: verified.id,
            session: claims.session_id,
            until: new Date(untilMs).toISOString(),
          }
        }
      } catch {
        actor = null
      }
    }
  }

  const billingActorOk = checkBilling && actor !== null && !googleLive?.error && googleLive?.data === true
  const pilotActorOk = checkPilot && actor !== null && !registryLive?.error && registryLive?.data === true

  // Wave 2: execute own-row reads only after Wave 1 identity & live session pass.
  const admin = pilotActorOk ? createAdminClient() : null
  const googleLinked = user.identities?.some(identityItem => identityItem.provider === 'google')
  const [linkAllowed, legacyMembership, ownedResult, pilotSessionResult, pilotExpiredResult] = await Promise.all([
    (async () => {
      if (view !== 'home' || !actor || googleLinked || process.env.HUB_GOOGLE_PUBLIC_ENABLED !== 'true' ||
          process.env.HUB_GOOGLE_LINK_PILOT_EMAIL?.trim()) return false
      try {
        const link = await db.rpc('hub_google_link_session_is_live').setHeader('Authorization', 'Bearer ' + token)
          .abortSignal(AbortSignal.timeout(2500))
        return !link.error && link.data === true
      } catch {
        return false
      }
    })(),
    (async () => {
      try {
        return await db.from('tenant_members').select('tenant_id')
          .eq('user_id', user.id).eq('is_active', true).eq('role', 'owner')
          .limit(1).maybeSingle()
      } catch {
        return null
      }
    })(),
    billingActorOk
      ? db.rpc('core_v2_stock_owned_workspaces')
          .setHeader('Authorization', 'Bearer ' + token)
          .abortSignal(AbortSignal.timeout(4000))
      : Promise.resolve(null),
    pilotActorOk && admin && actor
      ? admin.rpc('lms_pilot_session', {
          p_action: 'check',
          p_hash: null,
          p_subject: actor.subject,
          p_session: actor.session,
          p_until: actor.until,
        }).abortSignal(AbortSignal.timeout(3500))
      : Promise.resolve(null),
    pilotActorOk && admin && actor
      ? admin.rpc('lms_pilot_expired', {
          p_subject: actor.subject,
          p_session: actor.session,
        }).abortSignal(AbortSignal.timeout(2000))
      : Promise.resolve(null),
  ])

  let accessReady = false
  let legacyReadDenied = false
  let legacyTenantId: string | null = null
  if (legacyMembership) {
    accessReady = !legacyMembership.error
    legacyReadDenied = legacyMembership.error?.code === '42501' && legacyMembership.data === null
    if (accessReady && typeof legacyMembership.data?.tenant_id === 'string' && legacyMembership.data.tenant_id) {
      legacyTenantId = legacyMembership.data.tenant_id
    }
  }
  if (legacyTenantId) redirect('/hub')

  const final = await db.auth.getSession()
  const tokenStable = !final.error && final.data.session?.access_token === token

  let billing: StockBillingAccount | null = checkBilling ? { status: 'unavailable', workspaces: [] } : null
  if (billingActorOk && tokenStable && actor && Date.parse(actor.until) > Date.now() && ownedResult && !ownedResult.error) {
    const rows = z.array(stockBillingWorkspace).max(20).safeParse(ownedResult.data)
    if (
      rows.success &&
      rows.data.every(row => row.ownerId === actor.subject) &&
      new Set(rows.data.map(row => row.companyId)).size === rows.data.length
    ) {
      billing = { status: 'ready', workspaces: rows.data }
    }
  }

  let lms: string | null = null
  if (pilotActorOk && tokenStable && actor && Date.parse(actor.until) > Date.now()) {
    if (pilotSessionResult && !pilotSessionResult.error) {
      if (pilotSessionResult.data === true) {
        lms = 'pilot'
      } else if (pilotExpiredResult && !pilotExpiredResult.error && pilotExpiredResult.data === true && Date.parse(actor.until) > Date.now()) {
        lms = 'expired'
      }
    }
  }

  // Skip the multi-hop legacy E1 workspace summary when v2 billing already verified owned workspaces.
  let workspace: HubOwnedWorkspace = { status: 'unavailable' }
  if (billing?.status === 'ready' && billing.workspaces.length > 0) {
    workspace = { status: 'unavailable' }
  } else {
    workspace = await readOwnedHubWorkspace(db, user.id)
  }

  if (legacyReadDenied && workspace.status === 'empty' && googleLinked && (hostedBasicEnabled() || managedSandboxEnabled())) {
    const plans = await readCatalogPlans('stock')
    accessReady = plans?.some(plan => plan?.platform === 'stock' && approvedOffer(plan)?.publicTier === 'basic') === true
  }

  const fullName = user.user_metadata?.full_name
  const account: HubAccountPageData['account'] = Object.freeze({
    email: user.email,
    googleLinked,
    googleLinkAllowed: linkAllowed && tokenStable && !!actor && Date.parse(actor.until) > Date.now(),
    name: typeof fullName === 'string' ? fullName.trim().slice(0, 120) : '',
    accessReady: accessReady && workspace.status !== 'unavailable',
    workspace,
  })

  return { account, billing, lms }
}
