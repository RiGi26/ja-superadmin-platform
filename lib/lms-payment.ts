import 'server-only'
import postgres from 'postgres'
import { createClient as createBilling } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { lmsClientId } from '@/lib/lms-owner'
import { BASIC_PRO_RELEASE_AUTHORIZED, LMS_OFFERS } from '@/lib/plan-catalog'
import { duitkuSandbox } from '@/lib/stock-duitku'
import { startSandbox, settleSandbox } from './lms-sandbox.mjs'

export function lmsCheckoutEnabled() {
  return BASIC_PRO_RELEASE_AUTHORIZED && !!lmsClientId() && process.env.LMS_DUITKU_SANDBOX === 'true'
}

function database(url: string | undefined, ref: string) {
  const address = new URL(url || '')
  if (address.protocol !== 'postgresql:' || address.hostname !== 'db.' + ref + '.supabase.co' ||
      address.pathname !== '/postgres' || address.port !== '5432' || address.search || address.hash ||
      address.username !== 'lms_sandbox' || !address.password) throw Error('INVALID_DATABASE')
  const sql = postgres(address.href, { ssl: 'verify-full', prepare: false, max: 1, connect_timeout: 5,
    connection: { statement_timeout: 5000, lock_timeout: 2000 } })
  const query = (tx: Pick<typeof sql,'unsafe'>) => async (text: string, values: string[] = []) =>
    ({ rows: await tx.unsafe(text, values) })
  return {
    query: query(sql),
    transaction: (run: (db: {query: ReturnType<typeof query>}) => Promise<unknown>) =>
      sql.begin(tx => run({query: query(tx)})),
    close: () => sql.end({timeout: 2}),
  }
}

export async function lmsPayment(request: Request, callback: boolean) {
  const pilot = process.env.BILLING_SANDBOX_UAT_ENABLED === 'true' && process.env.LMS_DUITKU_SANDBOX !== 'true'
  if (!pilot && !lmsCheckoutEnabled()) return new Response(null,{status:404})
  if (new URL(request.url).origin !== 'https://hub.webzoka.com' ||
      (!callback && request.headers.get('origin') !== 'https://hub.webzoka.com')) return new Response(null,{status:403})
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
    return new Response(null,{status:415})
  const body = await request.text()
  if (body.length>16384) return new Response(null,{status:400})
  const form = new URLSearchParams(body)
  const connections: ReturnType<typeof database>[] = []
  try {
    if (pilot) return await (await import('./lms-payment-pilot')).pilotPayment(form, callback)
    const gateway = duitkuSandbox('lms')
    if (callback) {
      try { gateway.verify(form) } catch { return new Response(null,{status:400}) }
    }
    const actor = callback ? null : await verifyNativeCoreSession(await createClient())
    const plan = LMS_OFFERS.find(p => p.id === form.get('plan'))
    if (!callback && (!actor?.customer || !plan || form.getAll('plan').length !== 1))
      return new Response(null,{status:403})
    const core = database(process.env.LMS_SANDBOX_CORE_URL,'mcvekinhgcqygfddyifs')
    connections.push(core)
    const ledger = database(process.env.LMS_SANDBOX_LEDGER_URL,'hxhusfkrlafxdnyasmsu')
    connections.push(ledger)
    if (callback) {
      const lms = database(process.env.LMS_SANDBOX_PORTAL_URL,'jqypnrwegqyjteparqpv')
      connections.push(lms)
      const billing = createBilling('https://hxhusfkrlafxdnyasmsu.supabase.co',
        process.env.LMS_SANDBOX_LEDGER_SERVICE_KEY || '',{auth:{persistSession:false,autoRefreshToken:false}})
      await settleSandbox({core,ledger,lms,billing,gateway},form)
      return new Response('OK')
    }
    if (!actor || !plan) return new Response(null,{status:403})
    const {rows} = await ledger.query(`select binding_id as binding, tenant_id as tenant, subject,
      company_id as company, reservation_id as reservation, member_id as member, lms_user as "user"
      from lms_billing_private.approvals where subject=$1 and revoked_at is null`,[actor.subject])
    const owner = await core.query('select email from auth.users where id=$1 and email_confirmed_at is not null and deleted_at is null',[actor.subject])
    if (rows.length!==1 || !rows[0].member || !rows[0].user || !owner.rows[0]?.email ||
        Date.parse(actor.until)<=Date.now()) return new Response(null,{status:403})
    const result = await startSandbox({ledger,core,gateway},rows[0],plan.id,owner.rows[0].email)
    return Response.redirect(result.redirect,303)
  } catch {
    return new Response(null,{status:503})
  } finally {
    await Promise.allSettled(connections.map(db => db.close()))
  }
}
