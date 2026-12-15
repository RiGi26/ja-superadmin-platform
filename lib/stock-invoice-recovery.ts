import 'server-only'
import { z } from 'zod'
import { readStockBillingAccount } from '@/lib/stock-self-payment'
import { STOCK_PAID_BILLING_RUNTIME_ENABLED } from '@/lib/stock-purchase-policy'
import { createAdminClient } from '@/lib/supabase/admin'
import { readVerifiedMidtransPayment } from '@/lib/midtrans-payment'
import { markVerifiedInvoicePaid } from '@/lib/verified-subscription-payment'
import { markInvoiceStatus } from '@/lib/billing'
import { deliverStockPaidActivation } from '@/lib/stock-paid-activation'
import { after } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'

/** Recheck an already issued invoice. This path cannot create a charge. */
export async function refreshStockInvoice(invoiceId: unknown): Promise<void> {
  if (!STOCK_PAID_BILLING_RUNTIME_ENABLED || !z.uuid().safeParse(invoiceId).success) return
  try {
    const account = await readStockBillingAccount()
    if (account.status !== 'ready') return
    const workspace = account.workspaces.find(row => row.invoices.some(invoice => invoice.id === invoiceId))
    const own = workspace?.invoices.find(invoice => invoice.id === invoiceId)
    if (!workspace || !own) return
    if (!rateLimit(`stock:invoice:${own.id}`, 12, 5 * 60_000).allowed) return
    const managed = managedSandboxEnabled()
    if (!managed && process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co') {
      if (own.status !== 'paid') {
        if (!['unpaid', 'awaiting_payment'].includes(own.status)) return
        const { refreshWz05SandboxInvoice } = await import('@/lib/wz05-sandbox-billing')
        const result = await refreshWz05SandboxInvoice(own.id, workspace.companyId, workspace.ownerId)
        if (result.state !== 'paid' || result.invoiceId !== own.id) return
      }
      const { deliverWz05PaidActivation } = await import('@/lib/stock-paid-activation')
      after(() => deliverWz05PaidActivation(own.id))
      return
    }
    const stored = managed
      ? await createAdminClient().rpc('core_v2_stock_sandbox_invoice', { p_invoice: own.id, p_tenant: workspace.coreTenantId })
      : await createAdminClient().from('subscription_invoices')
      .select('id,tenant_id,plan_id,period,amount,status,midtrans_order_id,midtrans_mode')
      .eq('id', own.id).eq('tenant_id', workspace.coreTenantId).maybeSingle()
    const invoice = stored.data
    if (stored.error || !invoice || invoice.id !== own.id || invoice.tenant_id !== workspace.coreTenantId ||
        invoice.plan_id !== own.planId || invoice.period !== 'monthly' || Number(invoice.amount) !== own.amount ||
        !invoice.midtrans_order_id || !['sandbox', 'production'].includes(invoice.midtrans_mode)) return
    if (managed && (invoice.midtrans_mode !== 'sandbox' || !/^WZ08-SUB-\d{4}-[A-F0-9]{8}-MON$/.test(invoice.midtrans_order_id))) return
    // Recheck current native Owner after the privileged invoice read.
    const fresh = await readStockBillingAccount()
    if (fresh.status !== 'ready' || !fresh.workspaces.some(row => row.companyId === workspace.companyId &&
        row.coreTenantId === workspace.coreTenantId && row.invoices.some(item => item.id === own.id))) return
    if (invoice.status === 'paid') {
      after(() => deliverStockPaidActivation(workspace.coreTenantId, own.id).then(() => {}))
      return
    }
    if (!['unpaid', 'awaiting_payment'].includes(invoice.status)) return
    if (managed && process.env.STOCK_DUITKU_SANDBOX === 'true') {
      const { reconcileDuitku } = await import('@/lib/stock-duitku-reconcile')
      const dk = await reconcileDuitku(invoice.midtrans_order_id)
      if (dk) {
        if (dk.paid && dk.invoice === own.id && dk.tenant === workspace.coreTenantId)
          after(() => deliverStockPaidActivation(workspace.coreTenantId, own.id).then(() => {}))
        return
      }
    }
    const verified = await readVerifiedMidtransPayment(invoice)
    if (managed) {
      const { commitVerifiedManagedPayment } = await import('@/lib/stock-billing-v2-webhook')
      const result = await commitVerifiedManagedPayment(invoice, verified)
      if (result.activation?.invoiceId === own.id && result.activation.tenantId === workspace.coreTenantId) {
        after(() => deliverStockPaidActivation(workspace.coreTenantId, own.id).then(() => {}))
      }
      return
    }
    if (verified.paid) {
      await markVerifiedInvoicePaid({ midtransOrderId: invoice.midtrans_order_id, mode: verified.mode,
        amount: verified.amount, raw: verified.data })
    } else if (verified.failed) {
      await markInvoiceStatus({ midtransOrderId: invoice.midtrans_order_id,
        status: verified.status === 'expire' ? 'expired' : 'failed', paymentType: verified.paymentType, raw: verified.data })
    }
  } catch { /* Unknown provider results stay pending; never issue another charge. */ }
}
