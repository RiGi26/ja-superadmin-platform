import { after } from 'next/server'
import { duitkuSandbox } from '@/lib/stock-duitku'
import { reconcileDuitku } from '@/lib/stock-duitku-reconcile'
import { deliverStockPaidActivation } from '@/lib/stock-paid-activation'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'
import { sendOpsAlert } from '@/lib/ops-alert'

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
  const orderId = verified.order.slice(3)
  try {
    const result = await reconcileDuitku(orderId, verified)
    if (!result || result.pending) {
      after(() => sendOpsAlert({
        key: `duitku_webhook_pending:${orderId}`,
        subject: 'Webhook Duitku belum terkonfirmasi (503)',
        severity: 'warning',
        details: { orderId, code: verified.code, amount: verified.amount, pending: Boolean(result?.pending) },
      }))
      return new Response(null, { status: 503 })
    }
    if (result.paid) after(async () => { await deliverStockPaidActivation(result.tenant, result.invoice) })
    return new Response('OK')
  } catch (err) {
    after(() => sendOpsAlert({
      key: `duitku_webhook_error:${orderId}`,
      subject: 'Webhook Duitku gagal diproses (503)',
      severity: 'critical',
      details: { orderId, code: verified.code, amount: verified.amount, error: err instanceof Error ? err.message : 'unknown' },
    }))
    return new Response(null, { status: 503 })
  }
}
