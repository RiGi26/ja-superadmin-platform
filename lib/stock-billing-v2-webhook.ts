import { createAdminClient } from '@/lib/supabase/admin'
import { z } from 'zod'
import { verifyMidtransSignature, serverKeyForMode } from '@/lib/midtrans'
import { readVerifiedMidtransPayment } from '@/lib/midtrans-payment'

const settlement = z.object({ firstTransition: z.boolean(), tenantId: z.uuid(), invoiceId: z.uuid() })

/**
 * Managed (v2) billing notification branch.
 *
 * The retained-dev realm routes notifications through the WZ-05 sandbox handler,
 * which only knows `WZ05-SUB-…` orders. The managed v2 stack keeps its invoices in
 * `wz08_v2_finance.subscription_invoices`; this branch settles one only when the
 * order exists there, the Midtrans signature verifies, the Status API reports the
 * payment as paid, and the database RPC re-validates everything.
 *
 * Returns `handled: false` when the order is not a managed v2 order so the caller
 * keeps its existing behaviour.
 */
export async function applyManagedBillingNotification(input: {
  orderId: string
  statusCode: string
  grossAmount: string
  signatureKey: string
}): Promise<{ handled: boolean; note?: string; activation?: { tenantId: string; invoiceId: string } }> {
  const db = createAdminClient()
  // The managed finance schema is not exposed through PostgREST; the closed RPC
  // reads one invoice for service_role only.
  const { data: invoice, error } = await db.rpc('core_v2_billing_invoice', { p_order: input.orderId })
  if (error) throw new Error('MANAGED_INVOICE_LOOKUP_FAILED')
  if (!invoice || typeof invoice !== 'object' || Array.isArray(invoice)) return { handled: false }

  const mode = invoice.midtrans_mode
  if ((mode !== 'sandbox' && mode !== 'production') || invoice.midtrans_order_id !== input.orderId ||
      !z.uuid().safeParse(invoice.tenant_id).success) throw new Error('MANAGED_INVOICE_MISMATCH')
  const signatureSecret = (mode === 'sandbox'
    ? process.env.MIDTRANS_SIGNATURE_SECRET_SANDBOX : process.env.MIDTRANS_SIGNATURE_SECRET_PRODUCTION)?.trim()
  const serverKey = serverKeyForMode(mode)
  if (!signatureSecret || !serverKey || signatureSecret === serverKey) {
    console.error('stock_webhook:signing_configuration_missing')
    throw new Error('MANAGED_WEBHOOK_CONFIGURATION')
  }
  if (!verifyMidtransSignature({
    orderId: input.orderId,
    statusCode: input.statusCode,
    grossAmount: input.grossAmount,
    signatureKey: input.signatureKey,
    signatureSecret,
    mode,
  })) {
    console.warn('stock_webhook:invalid_signature')
    return { handled: true, note: 'signature_mismatch' }
  }

  if (!/^\d+(?:\.00)?$/.test(input.grossAmount) || Number(input.grossAmount) !== Number(invoice.amount)) {
    throw new Error('MANAGED_AMOUNT_MISMATCH')
  }
  const verified = await readVerifiedMidtransPayment(invoice)
  return commitVerifiedManagedPayment(invoice, verified)
}

export async function commitVerifiedManagedPayment(
  invoice: { midtrans_order_id: string; tenant_id: string },
  verified: Awaited<ReturnType<typeof readVerifiedMidtransPayment>>,
) {
  const db = createAdminClient()
  const { order_id, currency, gross_amount, status_code, transaction_status, fraud_status, payment_type, transaction_id } = verified.data
  const payment = {
    p_order: invoice.midtrans_order_id,
    p_mode: verified.mode,
    p_amount: verified.amount,
    p_verified_status: { order_id, currency, gross_amount, status_code, transaction_status, fraud_status, payment_type, transaction_id },
  }
  if (verified.failed) {
    const closed = await db.rpc('core_v2_billing_close_invoice', payment)
    if (closed.error || closed.data !== true) throw new Error('MANAGED_INVOICE_CLOSE_FAILED')
    return { handled: true, note: 'not_paid' }
  }
  if (!verified.paid) return { handled: true, note: 'not_paid' }

  const { data, error: applyError } = await db.rpc('wz08_managed_apply_verified_subscription_payment', payment)
  const result = settlement.safeParse(data)
  if (applyError || !result.success || result.data.tenantId !== invoice.tenant_id) {
    throw new Error('MANAGED_PAYMENT_APPLY_FAILED')
  }
  return { handled: true, note: 'paid', activation: { tenantId: result.data.tenantId, invoiceId: result.data.invoiceId } }
}
