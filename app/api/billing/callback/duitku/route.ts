import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  duitkuAdapter,
  logWebhookAttempt,
  mapDuitkuCallbackResultCode,
  normalizeGatewayMode,
  type DuitkuCallbackPayload,
} from '@/lib/payments'
import { markInvoicePaid, markInvoiceStatus } from '@/lib/billing'

function pickString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return ''
}

async function parseDuitkuCallbackBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? ''
  if (contentType.includes('application/json')) {
    const json = await request.json().catch(() => null)
    return json && typeof json === 'object' ? (json as Record<string, unknown>) : null
  }

  // Duitku POP mengirim callback sebagai application/x-www-form-urlencoded.
  const rawText = await request.text().catch(() => '')
  if (!rawText) return null
  if (rawText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawText) as unknown
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
    } catch {
      // fallback ke URLSearchParams di bawah
    }
  }
  const params = new URLSearchParams(rawText)
  const out: Record<string, unknown> = {}
  for (const [key, value] of params.entries()) {
    out[key] = value
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * POST /api/billing/callback/duitku — notifikasi callback Duitku POP.
 * Verifikasi tanda tangan MD5 (timing-safe) dilakukan terhadap environment
 * tempat invoice DIBUAT (gateway_mode), serta pengecekan nominal invoice
 * (money-safety) sebelum menandai invoice lunas.
 */
export async function POST(request: Request) {
  let rawBody: Record<string, unknown> | null = null
  try {
    rawBody = await parseDuitkuCallbackBody(request)
    if (!rawBody) {
      await logWebhookAttempt({
        provider: 'duitku',
        httpStatus: 400,
        signatureValid: false,
        errorMessage: 'empty_or_invalid_body',
      })
      return NextResponse.json({ ok: false, error: 'Body callback tidak valid.' }, { status: 400 })
    }

    const payload: DuitkuCallbackPayload = {
      merchantCode: pickString(rawBody, 'merchantCode'),
      amount: pickString(rawBody, 'amount'),
      merchantOrderId: pickString(rawBody, 'merchantOrderId'),
      productDetail: pickString(rawBody, 'productDetail') || null,
      additionalParam: pickString(rawBody, 'additionalParam') || null,
      paymentCode: pickString(rawBody, 'paymentCode') || null,
      resultCode: pickString(rawBody, 'resultCode'),
      merchantUserId: pickString(rawBody, 'merchantUserId') || null,
      reference: pickString(rawBody, 'reference') || null,
      signature: pickString(rawBody, 'signature'),
      spUserHash: pickString(rawBody, 'spUserHash') || null,
    }

    if (!payload.merchantOrderId || !payload.merchantCode || !payload.amount || !payload.signature) {
      await logWebhookAttempt({
        provider: 'duitku',
        externalRef: payload.merchantOrderId || null,
        eventType: payload.resultCode || null,
        httpStatus: 400,
        signatureValid: false,
        payload: rawBody,
        errorMessage: 'missing_required_fields',
      })
      return NextResponse.json({ ok: false, error: 'Parameter callback tidak lengkap.' }, { status: 400 })
    }

    const db = createAdminClient()
    const { data: invoice } = await db
      .from('subscription_invoices')
      .select('id, amount, status, gateway_mode')
      .eq('gateway_ref', payload.merchantOrderId)
      .maybeSingle()

    const mode = normalizeGatewayMode(invoice?.gateway_mode)
    const signatureValid = duitkuAdapter.verifyCallback({ payload, mode })

    if (!signatureValid) {
      console.warn('[billing/callback/duitku] invalid signature:', payload.merchantOrderId)
      await logWebhookAttempt({
        provider: 'duitku',
        externalRef: payload.merchantOrderId,
        eventType: payload.resultCode || null,
        httpStatus: 400,
        signatureValid: false,
        payload: rawBody,
        errorMessage: 'signature_mismatch',
      })
      return NextResponse.json({ ok: false, error: 'Signature tidak valid.' }, { status: 400 })
    }

    if (!invoice) {
      await logWebhookAttempt({
        provider: 'duitku',
        externalRef: payload.merchantOrderId,
        eventType: payload.resultCode || null,
        httpStatus: 200,
        signatureValid: true,
        payload: rawBody,
        errorMessage: 'invoice_not_found',
      })
      return NextResponse.json({ received: true, note: 'invoice_not_found' })
    }

    const callbackAmount = Math.round(Number(payload.amount))
    if (!Number.isFinite(callbackAmount) || callbackAmount !== invoice.amount) {
      console.warn(
        '[billing/callback/duitku] amount mismatch:',
        payload.merchantOrderId,
        callbackAmount,
        invoice.amount,
      )
      await logWebhookAttempt({
        provider: 'duitku',
        externalRef: payload.merchantOrderId,
        eventType: payload.resultCode || null,
        httpStatus: 400,
        signatureValid: true,
        payload: rawBody,
        errorMessage: `amount_mismatch:${callbackAmount}!=${invoice.amount}`,
      })
      return NextResponse.json({ ok: false, error: 'Nominal tidak sesuai.' }, { status: 400 })
    }

    const mapped = mapDuitkuCallbackResultCode(payload.resultCode)

    if (mapped === 'paid') {
      await markInvoicePaid({
        orderId: payload.merchantOrderId,
        paymentType: payload.paymentCode,
        reference: payload.reference,
        raw: rawBody,
      })
    } else if (mapped === 'failed') {
      await markInvoiceStatus({
        orderId: payload.merchantOrderId,
        status: 'failed',
        paymentType: payload.paymentCode,
        reference: payload.reference,
        raw: rawBody,
      })
    } else {
      await markInvoiceStatus({
        orderId: payload.merchantOrderId,
        status: 'awaiting_payment',
        paymentType: payload.paymentCode,
        reference: payload.reference,
        raw: rawBody,
      })
    }

    await logWebhookAttempt({
      provider: 'duitku',
      externalRef: payload.merchantOrderId,
      eventType: `resultCode:${payload.resultCode}:${mapped}`,
      httpStatus: 200,
      signatureValid: true,
      payload: rawBody,
    })

    return NextResponse.json({ received: true, status: mapped })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown'
    console.error('[billing/callback/duitku] error:', message)
    await logWebhookAttempt({
      provider: 'duitku',
      httpStatus: 500,
      signatureValid: false,
      payload: rawBody,
      errorMessage: message,
    })
    return NextResponse.json({ ok: false, error: 'Callback processing error.' }, { status: 500 })
  }
}
