import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'

async function pilotStatus(hash?: string) {
  if (process.env.BILLING_SANDBOX_UAT_ENABLED !== 'true' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://mcvekinhgcqygfddyifs.supabase.co') return null
  try {
    const actor = await verifyNativeCoreSession(await createClient())
    if (!actor.customer || !(Date.parse(actor.until) > Date.now())) return null
    const {data,error} = await createAdminClient().rpc('lms_pilot_session', {
      p_action: hash ? 'issue' : 'check', p_hash: hash ?? null,
      p_subject: actor.subject, p_session: actor.session, p_until: actor.until,
    }).abortSignal(AbortSignal.timeout(3500))
    if (error || Date.parse(actor.until) <= Date.now()) return null
    if (data === true) return 'pilot'
    if (hash !== undefined) return null
    const expired = await createAdminClient().rpc('lms_pilot_expired', {
      p_subject: actor.subject, p_session: actor.session,
    }).abortSignal(AbortSignal.timeout(2000))
    return !expired.error && expired.data === true && Date.parse(actor.until) > Date.now() ? 'expired' : null
  } catch { return null }
}

export async function pilotOwner(hash: string) {
  return !!hash && await pilotStatus(hash) === 'pilot'
}

export function pilotCard() {
  return pilotStatus()
}
