import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { LMS_OFFERS } from '@/lib/plan-catalog'
import { duitkuSandbox } from '@/lib/stock-duitku'

async function rpc(action: string, args: Record<string, unknown>) {
  const { data, error } = await createAdminClient().rpc('lms_payment_pilot', { p_action: action, ...args })
    .abortSignal(AbortSignal.timeout(4000))
  if (error) throw Error('PILOT_UNAVAILABLE')
  return data
}

async function identity() {
  const actor = await verifyNativeCoreSession(await createClient())
  return actor.customer && Date.parse(actor.until) > Date.now()
    ? { p_subject: actor.subject, p_session: actor.session } : null
}

export async function paymentOffer() {
  try {
    const actor = await identity()
    if (!actor) return null
    const row = await rpc('view', actor)
    const plan = LMS_OFFERS.find(p => p.id === row?.plan)
    return plan ? { plan, paid: row.paid === true, pending: row.pending === true } : null
  } catch { return null }
}

export async function pilotPayment(form: URLSearchParams, callback: boolean) {
  const gateway = duitkuSandbox('lms-pilot')
  if (callback) {
    let result
    try { result = gateway.verify(form) } catch { return new Response(null, { status: 400 }) }
    const { order, reference, amount, code } = result
    if (code !== '00' || await gateway.status(order, reference, amount) !== '00')
      return new Response(null, { status: 409 })
    const paid = await rpc('paid', { p_invoice: order.slice(7), p_merchant: gateway.merchant,
      p_reference: reference, p_amount: amount })
    return paid === true ? new Response('OK') : new Response(null, { status: 409 })
  }
  const plan = LMS_OFFERS.find(p => p.id === form.get('plan'))
  if (!plan || form.getAll('plan').length !== 1) return new Response(null, { status: 403 })
  const actor = await identity()
  if (!actor) return new Response(null, { status: 403 })
  const args = { ...actor, p_plan: plan.id, p_merchant: gateway.merchant }
  const row = await rpc('start', args)
  if (!row) return new Response(null, { status: 403 })
  if (!row.fresh) return Response.redirect(gateway.redirect(row.reference), 303)
  const reference = await gateway.create('DK-LMS-' + row.invoice, row.email, plan.price)
  if (await rpc('link', { ...args, p_invoice: row.invoice, p_reference: reference }) !== true)
    throw Error('PILOT_UNCONFIRMED')
  return Response.redirect(gateway.redirect(reference), 303)
}
