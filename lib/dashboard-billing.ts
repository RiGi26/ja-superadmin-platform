export interface SubscriptionDateInput {
  status: string
  trial_ends_at?: string | null
  current_period_end?: string | null
}

export function resolveSubscriptionEndDate(sub: SubscriptionDateInput): string | null {
  if (sub.status === 'trial') {
    return sub.trial_ends_at ?? sub.current_period_end ?? null
  }
  return sub.current_period_end ?? sub.trial_ends_at ?? null
}

export function formatRupiah(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0)
  if (!Number.isFinite(num)) return 'Rp 0'
  return `Rp ${Math.round(num).toLocaleString('id-ID')}`
}

export function resolveInvoiceRef(inv: {
  id: string
  gateway_ref?: string | null
  midtrans_order_id?: string | null
}): string {
  return inv.gateway_ref || inv.midtrans_order_id || inv.id.slice(0, 8).toUpperCase()
}

export function resolveInvoicePaymentUrl(inv: {
  payment_url?: string | null
  redirect_url?: string | null
}): string | null {
  const url = inv.payment_url ?? inv.redirect_url ?? null
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null
}

export function isInvoicePendingActionable(inv: {
  status: string
  created_at?: string | null
}): boolean {
  return inv.status === 'awaiting_payment' || inv.status === 'unpaid'
}

export function isInvoiceStale(
  inv: { status: string; created_at?: string | null },
  now: Date = new Date(),
  staleHours = 2,
): boolean {
  if (!isInvoicePendingActionable(inv) || !inv.created_at) return false
  const created = new Date(inv.created_at).getTime()
  if (Number.isNaN(created)) return false
  return now.getTime() - created >= staleHours * 3_600_000
}
