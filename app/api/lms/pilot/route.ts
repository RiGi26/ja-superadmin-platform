import { createHash, randomBytes } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { pilotOwner } from '@/lib/lms-pilot-owner'

const hub = 'https://hub.webzoka.com'
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'origin' }
const deny = () => new Response(null, { status: 403, headers })
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export async function POST(request: Request) {
  if (request.url !== hub + '/api/lms/pilot' || process.env.BILLING_SANDBOX_UAT_ENABLED !== 'true' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://mcvekinhgcqygfddyifs.supabase.co') return deny()
  try {
    const origin = request.headers.get('origin')
    if (origin === hub && !request.headers.has('authorization')) {
      const code = randomBytes(32).toString('hex')
      if (!await pilotOwner(digest(code))) return deny()
      const nonce = randomBytes(18).toString('base64')
      const target = 'https://lms.webzoka.com/api/auth/owner/pilot'
      return new Response(`<!doctype html><html lang="id"><meta charset="utf-8"><title>Buka LMS</title>
        <form method="post" action="${target}"><input type="hidden" name="code" value="${code}">
        <noscript><button>Buka LMS</button></noscript></form>
        <script nonce="${nonce}">document.forms[0].submit()</script></html>`, {
        headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; form-action https://lms.webzoka.com; frame-ancestors 'none'; base-uri 'none'` },
      })
    }
    if (origin !== null || request.headers.has('cookie')) return deny()
    const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    const action = request.headers.get('x-lms-action')
    if (!token || !action || !['exchange','read','close'].includes(action)) return deny()
    const handle = action === 'exchange' ? randomBytes(32).toString('hex') : null
    const {data,error} = await createAdminClient().rpc('lms_pilot_session', {
      p_action: action, p_hash: digest(token), p_new_hash: handle && digest(handle),
    }).abortSignal(AbortSignal.timeout(4000))
    if (error || !data) return deny()
    return Response.json({ link: data, handle }, { headers })
  } catch { return deny() }
}
