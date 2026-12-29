'use server'

import { redirect } from 'next/navigation'
import { rememberStockPurchase, startStockPurchase, readStockBillingAccount } from '@/lib/stock-self-payment'
import { stockCheckoutPath, stockPlanId, stockCompanyId, stockWorkspaceCreationPath } from '@/lib/stock-purchase-policy'
import { refreshStockInvoice } from '@/lib/stock-invoice-recovery'
import { getStockInvoiceExpiry } from '@/lib/stock-invoice-display'
import { rateLimit } from '@/lib/rate-limit'
import { STOCK_MEMBERSHIP_PREPARATION_ENABLED } from '@/lib/stock-membership-protocol'

const inFlightExpiryChecks = new Map<string, Promise<'paid' | 'failed' | 'expired' | 'awaiting_payment' | 'unpaid' | 'unavailable'>>()
import { createStockWorkspace, STOCK_CHECKOUT_WORKSPACE_CREATION_ENABLED } from '@/lib/stock-workspace-create'

function selection(form: FormData) {
  if ([...form.keys()].some(key => !['plan', 'company'].includes(key) && !key.startsWith('$ACTION_')) ||
      form.getAll('plan').length !== 1 || form.getAll('company').length > 1) return null
  const plan = stockPlanId(form.get('plan'))
  const company = form.has('company') ? stockCompanyId(form.get('company')) : undefined
  return plan && company !== null ? { plan, company } : null
}

export async function createCheckoutStockWorkspace(form: FormData): Promise<never> {
  const fields = [...form.keys()].filter(key => !key.startsWith('$ACTION_')).sort().join(',')
  const plan = stockPlanId(form.get('plan'))
  const commandId = stockCompanyId(form.get('creation'))
  if (fields !== 'companyName,creation,plan' || !plan || !commandId) redirect('/hub/store#stock-packages')
  const retry = stockWorkspaceCreationPath(plan, commandId)
  if (!STOCK_CHECKOUT_WORKSPACE_CREATION_ENABLED) redirect(retry + '&result=closed')

  const result = await createStockWorkspace({ commandId, companyName: form.get('companyName') })
  if (result.status !== 'reserved') {
    const status = result.status === 'closed' ? 'closed' : 'workspace_' + result.status
    redirect(retry + '&result=' + status)
  }
  const { companyId, instanceId } = result.workspace
  const intent = await rememberStockPurchase(plan, companyId)
  const ready = intent?.companyId === companyId && intent.reservationId === instanceId
  redirect(stockCheckoutPath(plan, companyId) + (ready ? '' : '&result=workspace_reserved'))
}

export async function prepareStockWorkspace(form: FormData): Promise<never> {
  const selected = selection(form)
  if (!selected) redirect('/hub/store#stock-packages')
  const intent = await rememberStockPurchase(selected.plan, selected.company)
  if (!intent) redirect(stockCheckoutPath(selected.plan, selected.company) + '&result=unavailable')
  if (intent.companyId && intent.reservationId) {
    redirect(`/hub/workspace?${new URLSearchParams({ commandId: intent.commandId, companyId: intent.companyId, reservationId: intent.reservationId })}`)
  }
  redirect('/hub/workspace')
}

export async function submitStockPayment(form: FormData): Promise<never> {
  const selected = selection(form)
  if (!selected?.company) redirect('/hub/store#stock-packages')
  const result = await startStockPurchase({ plan: selected.plan, company: selected.company })
  if (result.status === 'checkout') redirect(result.redirectUrl)
  if (result.status === 'paid') redirect('/hub/account?view=billing')
  redirect(stockCheckoutPath(selected.plan, selected.company) + `&result=${result.status}`)
}

export async function prepareStockMembership(form: FormData): Promise<never> {
  const selected = selection(form)
  if (!selected?.company) redirect('/hub/store#stock-packages')
  if (!STOCK_MEMBERSHIP_PREPARATION_ENABLED) redirect(stockCheckoutPath(selected.plan, selected.company) + '&result=closed')
  const intent = await rememberStockPurchase(selected.plan, selected.company)
  redirect(stockCheckoutPath(selected.plan, selected.company) + (!intent ? '&result=unavailable' : ''))
}

export async function refreshStockInvoiceAction(form: FormData): Promise<never> {
  if (![...form.keys()].some(key => key !== 'invoice' && !key.startsWith('$ACTION_')) && form.getAll('invoice').length === 1) {
    await refreshStockInvoice(form.get('invoice'))
  }
  redirect('/hub/account?view=billing')
}

/** Poll only an already paid, currently owned invoice; never create a charge. */
export async function checkStockActivationAction(invoice: string): Promise<'active' | 'pending' | 'unavailable'> {
  const account = await readStockBillingAccount()
  const workspace = account.status === 'ready' && account.workspaces.find(row => row.invoices.some(item => item.id === invoice && item.status === 'paid'))
  if (!workspace) return 'unavailable'
  if (workspace.activation === 'active') return 'active'
  if (workspace.activation !== 'pending') return 'unavailable'
  await refreshStockInvoice(invoice)
  return 'pending'
}

/** Reconcile an open owned invoice once it passes the 30-minute checkout window. */
export async function checkExpiredStockInvoiceAction(
  invoice: string,
): Promise<'paid' | 'failed' | 'expired' | 'awaiting_payment' | 'unpaid' | 'unavailable'> {
  const before = await readStockBillingAccount()
  if (before.status !== 'ready') return 'unavailable'
  const prior = before.workspaces.flatMap(row => row.invoices).find(item => item.id === invoice)
  if (!prior) return 'unavailable'
  if (!['unpaid', 'awaiting_payment'].includes(prior.status)) return prior.status
  // Server-side 30-minute window gate: refuse early automated reconciliation.
  const expiry = getStockInvoiceExpiry(prior.createdAt)
  if (!expiry?.expired) return prior.status
  const active = inFlightExpiryChecks.get(invoice)
  if (active) return active
  if (!rateLimit(`stock:expiry-sync:${invoice}`, 1, 60_000).allowed) return prior.status
  const work = (async () => {
    try {
      await refreshStockInvoice(invoice)
      const after = await readStockBillingAccount()
      if (after.status !== 'ready') return 'unavailable' as const
      const updated = after.workspaces.flatMap(row => row.invoices).find(item => item.id === invoice)
      return updated ? updated.status : 'unavailable' as const
    } finally {
      inFlightExpiryChecks.delete(invoice)
    }
  })()
  inFlightExpiryChecks.set(invoice, work)
  return work
}
