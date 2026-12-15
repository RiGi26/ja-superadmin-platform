import { after } from 'next/server'
import { duitkuSandbox } from '@/lib/stock-duitku'
import { reconcileDuitku } from '@/lib/stock-duitku-reconcile'
import { deliverStockPaidActivation } from '@/lib/stock-paid-activation'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'

export async function POST(request: Request) {
  if (!managedSandboxEnabled() || process.env.STOCK_DUITKU_SANDBOX !== 'true') return new Response(null, { status: 404 })
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
    return new Response(null, { status: 415 })
  let verified
  try {
    const body = await request.text()
    if (body.length > 16384) throw Error()
    verified = duitkuSandbox().verify(new URLSearchParams(body))
  } catch {
    return new Response(null, { status: 400 })
  }
  try {
    const result = await reconcileDuitku(verified.order.slice(3), verified)
    if (!result || result.pending) return new Response(null, { status: 503 })
    if (result.paid) after(async () => { await deliverStockPaidActivation(result.tenant, result.invoice) })
    return new Response('OK')
  } catch {
    return new Response(null, { status: 503 })
  }
}
