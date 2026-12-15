import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { verifyStockIdentityForCoreBridge } from '@/lib/stock-active-identity'
import { ACTIVE_CORE_REALM, ACTIVE_REQUEST_MAX_MS } from '@/lib/stock-active-protocol'
import { STOCK_MEMBERSHIP_RUNTIME_ENABLED, parseStockMembershipRequest,
  parseStockMembershipDecision, type StockMembershipDecision } from '@/lib/stock-membership-protocol'
import { stockPreparationDiagnostics } from '@/lib/stock-membership-preparation-diagnostics'

const authorityKeys = ['bindingId', 'bindingRevision', 'companyId', 'companyRevision',
  'coreSessionId', 'coreSubject', 'coreTenantId', 'instanceId', 'stockTenantId',
  'profileId', 'membershipId', 'membershipRevision', 'selectionRevision', 'role',
  'ownerMembershipId', 'ownerMembershipRevision'].sort().join(',')

function authorizeDiag(message: string) {
  try {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
    const origin = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
    if (!key || !origin) return
    void fetch(origin + '/rest/v1/hub_select_diag', { method: 'POST', keepalive: true,
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ msg: ('online_authorize: ' + message).slice(0, 900) }) }).catch(() => {})
  } catch { /* best effort */ }
}

/** Resolve the exact current v2 selection through Core's authoritative RPC. */
export async function authorizeStockMembershipRequest(input: unknown, token: string): Promise<
  { status: 'authorized'; decision: StockMembershipDecision } | { status: 'blocked' | 'denied' }
> {
  const diagnostic = stockPreparationDiagnostics('core_authorize')
  if (!STOCK_MEMBERSHIP_RUNTIME_ENABLED || process.env.NEXT_PUBLIC_SUPABASE_URL !== ACTIVE_CORE_REALM) {
    diagnostic.reason('gate_closed')
    return diagnostic.result({ status: 'blocked' })
  }
  // One server budget fits inside Stock's existing three-second request.
  // Native identity and authority reads cannot each restart that budget.
  const budgetMs = 2500
  const deadline = Date.now() + budgetMs
  let signal: AbortSignal | undefined
  const current = () => !signal?.aborted && Date.now() < deadline
  try {
    signal = AbortSignal.timeout(budgetMs)
    const request = parseStockMembershipRequest(input)
    diagnostic.at('native_identity')
    diagnostic.reason('native_identity_error')
    const actor = await verifyStockIdentityForCoreBridge(token, { signal })
    if (!current()) {
      diagnostic.reason('deadline')
      return diagnostic.result({ status: 'denied' })
    }
    if (actor.stockSubject !== request.stockSubject || actor.stockSessionId !== request.stockSessionId) {
      diagnostic.reason('identity_mismatch'); authorizeDiag('identity_mismatch')
      return diagnostic.result({ status: 'denied' })
    }
    if (actor.until <= Date.now()) {
      diagnostic.reason('identity_expired')
      return diagnostic.result({ status: 'denied' })
    }
    // The authority query requires the exact active identity pair and selection.
    diagnostic.at('membership_authority')
    diagnostic.reason('authority_error')
    const hosted = process.env.WZ05_HOSTED_BASIC_ENABLED === 'true'
      ? await (await import('@/lib/wz05-core-transport')).hostedBasicMembership('hostedAuthorize', [
        request.companyId, request.instanceId, actor.coreSubject, actor.stockSubject, actor.stockSessionId,
        new Date(actor.until).toISOString(), request.selectionRevision, request.profileId,
        request.membershipId, request.membershipRevision,
      ]) : null
    const result = hosted ?? await createAdminClient().rpc('core_stock_membership_authorize_request', {
      p_company: request.companyId, p_instance: request.instanceId,
      p_profile: request.profileId, p_membership: request.membershipId,
      p_membership_revision: request.membershipRevision,
      p_selection_revision: request.selectionRevision,
      p_stock_subject: actor.stockSubject, p_stock_session: actor.stockSessionId,
      p_core_subject: actor.coreSubject, p_verified_until: new Date(actor.until).toISOString(),
    }).abortSignal(signal)
    diagnostic.error(result.error)
    if (!current()) {
      diagnostic.reason('deadline')
      return diagnostic.result({ status: 'denied' })
    }
    if (result.error) { authorizeDiag('rpc:' + (result.error.code ?? '') + ':' + (result.error.message ?? '')); return diagnostic.result({ status: 'denied' }) }
    diagnostic.reason('authority_shape')
    if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data) ||
        Object.keys(result.data).sort().join(',') !== authorityKeys) {
      authorizeDiag('authority_shape')
      return diagnostic.result({ status: 'denied' })
    }
    if (actor.until <= Date.now()) {
      diagnostic.reason('identity_expired')
      return diagnostic.result({ status: 'denied' })
    }
    diagnostic.at('decision_parse')
    diagnostic.reason('decision_invalid')
    const issuedAt = Date.now()
    const decision = parseStockMembershipDecision({
      ...result.data, version: 2, stockSubject: actor.stockSubject, stockSessionId: actor.stockSessionId,
      method: request.method, path: request.path, nonce: request.nonce,
      // Core returns its current selection revision. Stock must independently
      // compare the matching local selection before admitting the operation.
      issuedAt, expiresAt: Math.min(issuedAt + ACTIVE_REQUEST_MAX_MS, actor.until),
    }, request, issuedAt)
    if (!current()) {
      diagnostic.reason('deadline')
      return diagnostic.result({ status: 'denied' })
    }
    if (decision.coreSubject !== actor.coreSubject) {
      diagnostic.reason('core_subject_mismatch')
      return diagnostic.result({ status: 'denied' })
    }
    diagnostic.reason('authorized')
    return diagnostic.result({ status: 'authorized', decision })
  } catch (error) { authorizeDiag('catch:' + (error instanceof Error ? error.message : String(error)))
    diagnostic.error(error)
    if (!current()) diagnostic.reason('deadline')
    return diagnostic.result({ status: 'denied' })
  }
}
