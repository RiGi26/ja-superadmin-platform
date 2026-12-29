import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { duitkuAdapter, normalizeGatewayMode } from '@/lib/payments'
import { markInvoicePaid, markInvoiceStatus } from '@/lib/billing'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'

/**
 * POST /api/billing/confirm — inquiry status invoice ke Duitku (cadangan
 * bila callback belum tiba atau dipicu manual dari Superadmin).
 * Body: { invoice_id }. Inquiry memakai gateway_mode saat invoice DIBUAT.
 */
export async function POST(request: Request) {
  try {
    const { invoice_id } = (await request.json().catch(() => ({}))) as { invoice_id?: string }
    if (!invoice_id) {
      return NextResponse.json({ error: 'invoice_id wajib' }, { status: 400 })
    }

    const rl = rateLimit(`billing:confirm:${invoice_id}`, 12, 5 * 60_000)
    if (!rl.allowed) return tooManyRequests(rl.retryAfter)

    const db = createAdminClient()
    const { data: inv } = await db
      .from('subscription_invoices')
      .select('gateway_ref, gateway_mode, status, amount')
      .eq('id', invoice_id)
      .maybeSingle()

    if (!inv?.gateway_ref) {
      return NextResponse.json({ error: 'invoice tidak ditemukan' }, { status: 404 })
    }
    if (inv.status === 'paid') {
      return NextResponse.json({ confirmed: true, status: 'paid' })
    }

    const mode = normalizeGatewayMode(inv.gateway_mode)
    const statusRes = await duitkuAdapter.checkStatus({
      orderId: inv.gateway_ref,
      mode,
    })

    if (!statusRes.ok) {
      return NextResponse.json(
        { confirmed: false, status: inv.status, error: statusRes.error ?? 'Gagal cek status Duitku' },
        { status: 502 },
      )
    }

    if (statusRes.status === 'paid') {
      if (statusRes.amount !== null && statusRes.amount !== inv.amount) {
        console.warn(
          '[billing/confirm] amount mismatch:',
          inv.gateway_ref,
          statusRes.amount,
          inv.amount,
        )
        return NextResponse.json(
          { confirmed: false, status: 'amount_mismatch', error: 'Nominal tidak sesuai invoice.' },
          { status: 409 },
        )
      }
      await markInvoicePaid({
        orderId: inv.gateway_ref,
        paymentType: statusRes.paymentType,
        reference: statusRes.reference,
        raw: statusRes.raw,
      })
      return NextResponse.json({ confirmed: true, status: 'paid' })
    }

    if (statusRes.status === 'pending') {
      await markInvoiceStatus({
        orderId: inv.gateway_ref,
        status: 'awaiting_payment',
        paymentType: statusRes.paymentType,
        reference: statusRes.reference,
        raw: statusRes.raw,
      })
      return NextResponse.json({ confirmed: false, status: 'awaiting_payment' })
    }

    const terminalStatus = statusRes.status === 'expired' ? 'expired' : 'failed'
    await markInvoiceStatus({
      orderId: inv.gateway_ref,
      status: terminalStatus,
      paymentType: statusRes.paymentType,
      reference: statusRes.reference,
      raw: statusRes.raw,
    })
    return NextResponse.json({ confirmed: false, status: terminalStatus })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown'
    console.error('[billing/confirm]', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
