import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'

export async function pilotOwner(hash?: string) {
  if (process.env.BILLING_SANDBOX_UAT_ENABLED !== 'true' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://mcvekinhgcqygfddyifs.supabase.co') return false
  try {
    const actor = await verifyNativeCoreSession(await createClient())
    if (!actor.customer || !(Date.parse(actor.until) > Date.now())) return false
    const {data,error} = await createAdminClient().rpc('lms_pilot_session', {
      p_action: hash ? 'issue' : 'check', p_hash: hash ?? null,
      p_subject: actor.subject, p_session: actor.session, p_until: actor.until,
    }).abortSignal(AbortSignal.timeout(3500))
    return !error && data === true && Date.parse(actor.until) > Date.now()
  } catch { return false }
}
