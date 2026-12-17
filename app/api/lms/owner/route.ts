import { timingSafeEqual, createHash } from 'node:crypto'
import { z } from 'zod'
import { verifyNativeCoreProvider } from '@/lib/core-registry-native'
import { createClient } from '@/lib/supabase/server'
import { lmsClientId, ownerBinding } from '@/lib/lms-owner'

const requestBody = z.union([
  z.strictObject({ token: z.string().min(1).max(8192) }),
  z.strictObject({ subject: z.uuid(), session: z.uuid() }),
])
const digest = (value: string) => createHash('sha256').update(value).digest()
const headers = { 'Cache-Control': 'private, no-store' }
const deny = () => new Response(null, { status: 403, headers })

export async function POST(request: Request) {
  const clientId = lmsClientId()
  const key = process.env.LMS_OWNER_BRIDGE_KEY
  if (!clientId || !key || request.url !== 'https://hub.webzoka.com/api/lms/owner' ||
      request.headers.has('origin') || request.headers.has('cookie') ||
      !timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest('Bearer ' + key))) return deny()
  try {
    const body = requestBody.parse(await request.json())
    let actor
    if ('token' in body) {
      const verified = await verifyNativeCoreProvider(await createClient(), body.token, clientId)
      if (!verified.customer || Date.parse(verified.until) <= Date.now()) return deny()
      actor = { subject: verified.subject, session: verified.session }
    } else actor = body
    const row = await ownerBinding(actor.subject, actor.session, true)
    if (!row) return deny()
    return Response.json({ ...row, ...actor }, { headers })
  } catch { return deny() }
}
