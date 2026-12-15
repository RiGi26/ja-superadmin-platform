import 'server-only'

type Operation = 'core_prepare' | 'core_confirm' | 'stock_callback' | 'core_authorize'
type Stage = 'input' | 'native_identity' | 'saved_intent' | 'native_recheck' | 'origin_read'
  | 'account_prepare' | 'membership_prepare' | 'receipt_parse' | 'receipt_match'
  | 'stock_context_read' | 'core_acknowledge' | 'acknowledgement_result'
  | 'repeat_prepare' | 'peer_prepare' | 'stock_commit' | 'peer_confirm'
  | 'confirmation_result' | 'final_native_recheck' | 'membership_authority' | 'decision_parse'
type Status = 'blocked' | 'denied' | 'unconfirmed' | 'prepared' | 'confirmed' | 'authorized'
type AuthorizationReason = 'input_invalid' | 'gate_closed' | 'native_identity_error' | 'identity_mismatch'
  | 'identity_expired' | 'deadline' | 'authority_error' | 'authority_shape'
  | 'decision_invalid' | 'core_subject_mismatch' | 'authorized'
const codes = new Set(['23503', '23505', '42501', '55P03', '57014', 'P0001', 'P0002', 'PGRST202', 'PGRST301', 'PGRST302'])

/** Request-local diagnostics only. Never accepts identity, URL, credential or
 * receipt fields. A broken log sink cannot change an authorization result.
 */
export function stockPreparationDiagnostics(operation: Operation) {
  const started = Date.now()
  let stage: Stage = 'input'
  let errorCode = 'NONE'
  let peerStatus: number | null = null
  let authorizationReason: AuthorizationReason = 'input_invalid'
  const checkpoints: { stage: Stage; elapsedMs: number }[] = []
  const elapsed = () => Math.max(0, Date.now() - started)
  return {
    reason(value: AuthorizationReason) { authorizationReason = value },
    at(value: Stage) {
      stage = value
      if (value === 'peer_prepare' || value === 'peer_confirm') peerStatus = null
      if (checkpoints.length < 16) checkpoints.push({ stage, elapsedMs: elapsed() })
    },
    error(value: unknown) {
      if (!value || typeof value !== 'object') return
      try {
        const code = 'code' in value ? value.code : undefined
        const name = 'name' in value ? value.name : undefined
        errorCode = typeof code === 'string' && codes.has(code) ? code
          : name === 'TimeoutError' ? 'TIMEOUT' : name === 'AbortError' ? 'ABORTED' : 'OTHER'
      } catch { errorCode = 'OTHER' }
    },
    http(value: number) {
      peerStatus = Number.isInteger(value) && value >= 100 && value <= 599 ? value : null
    },
    result<const T extends { status: Status }>(value: T): T {
      try {
        console.info('STOCK_PREPARATION_DIAGNOSTIC', {
          operation, stage, status: value.status, errorCode, peerStatus,
          ...(operation === 'core_authorize' ? { reason: authorizationReason } : {}),
          elapsedMs: elapsed(), checkpoints,
        })
      } catch { /* Logging must not affect custody, denial or acknowledgement. */ }
      return value
    },
  }
}
