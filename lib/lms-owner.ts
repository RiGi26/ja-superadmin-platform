import 'server-only'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'

export function lmsClientId() {
  const id = z.uuid().safeParse(process.env.LMS_SSO_CLIENT_ID)
  if (process.env.LMS_OWNER_SSO_ENABLED !== 'true' || !id.success ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://mcvekinhgcqygfddyifs.supabase.co' ||
      id.data === process.env.STOCK_SSO_CLIENT_ID || id.data === '75cda9f3-bc01-4415-979f-3d0d899229a4' ||
      (process.env.LMS_OWNER_BRIDGE_KEY?.length ?? 0) < 32) return null
  return id.data
}

const binding = z.strictObject({
  id: z.uuid(), lms_subject: z.uuid(), lms_tenant: z.uuid(), billing_tenant: z.uuid(),
  revision: z.number().int().positive().safe(),
})

export async function ownerBinding(subject: string, session: string, oauth: boolean) {
  const client = lmsClientId()
  if (!client) return null
  const { data, error } = await createAdminClient().rpc('core_lms_owner_binding', {
    p_subject: subject, p_session: session, p_client: oauth ? client : null,
  }).abortSignal(AbortSignal.timeout(3000))
  if (error) throw new Error('LMS_UNAVAILABLE')
  return data === null ? null : binding.parse(data)
}

export async function lmsCard() {
  if (!lmsClientId()) return null
  try {
    const actor = await verifyNativeCoreSession(await createClient())
    if (!actor.customer) return null
    const row = await ownerBinding(actor.subject, actor.session, false)
    if (Date.parse(actor.until) <= Date.now()) return 'unavailable'
    return row?.id ?? null
  } catch { return 'unavailable' }
}
