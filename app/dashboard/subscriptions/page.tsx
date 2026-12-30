import Link from 'next/link'
import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isCoreE1Mode, readCoreE1Companies, readCoreE1Invoices } from '@/lib/superadmin-e1-read'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { format, differenceInDays } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { CreditCard, ReceiptText } from 'lucide-react'
import {
  INVOICE_STATUS_META,
  StatusPill,
  TENANT_STATUS_META,
  getStatusMeta,
} from '@/components/dashboard/StatusPill'
import { InvoiceActions } from '@/components/dashboard/InvoiceActions'
import {
  formatRupiah,
  resolveInvoicePaymentUrl,
  resolveInvoiceRef,
  resolveSubscriptionEndDate,
} from '@/lib/dashboard-billing'
import {
  ACTIVE_PLATFORM_KEYS,
  getPlatformMeta,
  getPlatformShortLabel,
} from '@/lib/dashboard-platforms'

interface SearchParams {
  tab?: string
  status?: string
  product?: string
}

type InvoiceListRow = {
  id: string
  tenant_id: string
  period: string
  amount: number
  status: string
  provider?: string | null
  gateway_ref?: string | null
  gateway_mode?: string | null
  payment_url?: string | null
  midtrans_order_id?: string | null
  redirect_url?: string | null
  payment_type?: string | null
  paid_at?: string | null
  created_at: string
  tenant: { name?: string; platform?: string; slug?: string } | null
  plan: { tier_display_name?: string } | null
}

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const session = await requireSuperadminPage()
  const params = await searchParams
  const activeTab = params.tab === 'invoices' ? 'invoices' : 'subscriptions'
  const statusFilter = params.status ?? ''
  const productFilter = params.product === 'stock' || params.product === 'lms' ? params.product : ''

  if (isCoreE1Mode()) {
    const now = new Date()

    if (activeTab === 'invoices') {
      const invRes = await readCoreE1Invoices(session.userId, {
        product: productFilter,
        status: statusFilter,
        pageSize: 50,
      })

      return (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  Subscriptions &amp; Invoices
                </h1>
                <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
              </div>
              <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
                {invRes.ok ? `${invRes.data.total} invoice · Business & Learn Pilot` : 'Core E1 Invoices'}
              </p>
            </div>
            <TabSwitcher activeTab={activeTab} />
          </div>

          {!invRes.ok ? (
            <CoreE1ErrorBanner error={invRes.error} missingRpc={invRes.missingRpc} />
          ) : (
            <>
              <div className="flex gap-2 flex-wrap">
                {['', 'paid', 'awaiting_payment', 'unpaid', 'failed', 'expired'].map((s) => (
                  <Link
                    key={s || 'all'}
                    href={`/dashboard/subscriptions?tab=invoices${s ? `&status=${s}` : ''}${productFilter ? `&product=${productFilter}` : ''}`}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      statusFilter === s
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-card border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {s ? getStatusMeta(INVOICE_STATUS_META, s).label : 'Semua Status'}
                  </Link>
                ))}
                {(['', 'stock', 'lms'] as const).map((p) => (
                  <Link
                    key={p || 'all-p'}
                    href={`/dashboard/subscriptions?tab=invoices${statusFilter ? `&status=${statusFilter}` : ''}${p ? `&product=${p}` : ''}`}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      productFilter === p
                        ? 'bg-secondary text-foreground border-primary/40'
                        : 'bg-card border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {p === '' ? 'Semua Produk' : getPlatformShortLabel(p)}
                  </Link>
                ))}
              </div>

              <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[740px]">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                        <th className="px-4 py-3 text-left font-medium">Company &amp; Produk</th>
                        <th className="px-4 py-3 text-left font-medium">Order Ref</th>
                        <th className="px-4 py-3 text-left font-medium">Paket</th>
                        <th className="px-4 py-3 text-right font-medium">Nominal</th>
                        <th className="px-4 py-3 text-left font-medium">Status</th>
                        <th className="px-4 py-3 text-right font-medium">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invRes.data.items.map((inv) => {
                        const st = getStatusMeta(INVOICE_STATUS_META, inv.status)
                        const pm = getPlatformMeta(inv.product)
                        return (
                          <tr key={`${inv.product}-${inv.id}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                            <td className="px-4 py-3">
                              {inv.company_id ? (
                                <Link href={`/dashboard/tenants/${inv.company_id}`} className="font-medium text-foreground hover:text-primary">
                                  {inv.company_name ?? 'Company'}
                                </Link>
                              ) : (
                                <span className="font-medium text-foreground">{inv.company_name ?? '-'}</span>
                              )}
                              <div className="mt-1">
                                <StatusPill label={getPlatformShortLabel(inv.product)} tone={pm?.tone ?? 'neutral'} className="text-[10px] px-1.5 py-0" />
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs text-foreground">{inv.order_ref ?? inv.id.slice(0, 8)}</p>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {safeFormat(inv.created_at, 'd MMM yyyy HH:mm')}
                                {inv.mode ? ` · ${inv.mode}` : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-xs text-muted-foreground">{inv.plan_name ?? '-'}</td>
                            <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                              {formatRupiah(inv.amount)}
                            </td>
                            <td className="px-4 py-3">
                              <StatusPill label={st.label} tone={st.tone} dot />
                            </td>
                            <td className="px-4 py-3 text-right">
                              <InvoiceActions invoiceId={inv.id} status={inv.status} paymentUrl={inv.payment_url} compact />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {invRes.data.items.length === 0 && (
                  <p className="py-12 text-center text-sm text-muted-foreground">Tidak ada invoice ditemukan.</p>
                )}
              </div>
            </>
          )}
        </div>
      )
    }

    const compRes = await readCoreE1Companies(session.userId, { product: 'stock', pageSize: 50 })
    const filteredSubs = compRes.ok
      ? compRes.data.items.filter((c) => !statusFilter || c.stock_sub_status === statusFilter)
      : []

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Subscriptions &amp; Invoices
              </h1>
              <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
              {filteredSubs.length} langganan Business · Core E1
            </p>
          </div>
          <TabSwitcher activeTab={activeTab} />
        </div>

        {!compRes.ok ? (
          <CoreE1ErrorBanner error={compRes.error} missingRpc={compRes.missingRpc} />
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[680px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-3 text-left font-medium">Company</th>
                    <th className="px-4 py-3 text-left font-medium">Paket</th>
                    <th className="px-4 py-3 text-left font-medium">Status</th>
                    <th className="px-4 py-3 text-left font-medium">Delivery</th>
                    <th className="px-4 py-3 text-right font-medium">Berakhir</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSubs.map((row) => {
                    const st = getStatusMeta(TENANT_STATUS_META, row.stock_sub_status)
                    const days = row.stock_expires_at
                      ? differenceInDays(new Date(row.stock_expires_at), now)
                      : null
                    return (
                      <tr key={row.company_id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <Link href={`/dashboard/tenants/${row.company_id}`} className="font-medium text-foreground hover:text-primary">
                            {row.display_name}
                          </Link>
                          <p className="text-xs text-muted-foreground font-mono">{row.owner_email ?? '-'}</p>
                        </td>
                        <td className="px-4 py-3 text-foreground">
                          {row.stock_plan_name ?? '-'}
                          {row.stock_scheduled_plan_id ? (
                            <span className="ml-2 text-[11px] text-amber-600 dark:text-amber-400">(jadwal turun)</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill label={st.label} tone={st.tone} dot />
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            label={row.stock_delivery_state ?? '-'}
                            tone={row.stock_delivery_state === 'active' ? 'success' : row.stock_delivery_state === 'pending' ? 'danger' : 'neutral'}
                          />
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                          {safeFormat(row.stock_expires_at, 'd MMM yyyy')}
                          {days !== null ? ` (${days} hr)` : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {filteredSubs.length === 0 && (
              <p className="py-12 text-center text-sm text-muted-foreground">Belum ada langganan Business.</p>
            )}
          </div>
        )}
      </div>
    )
  }

  // Legacy DB fallback
  const db = createAdminClient()
  const now = new Date()

  let subscriptions: Array<Record<string, unknown>> = []
  let invoices: InvoiceListRow[] = []

  if (activeTab === 'invoices') {
    let invQuery = db
      .from('subscription_invoices')
      .select(`
        id, tenant_id, period, amount, status, provider, gateway_ref,
        gateway_mode, payment_url, midtrans_order_id, redirect_url,
        payment_type, paid_at, created_at,
        tenant:tenants!inner(name, platform, slug),
        plan:subscription_plans(tier_display_name)
      `)
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .order('created_at', { ascending: false })
      .limit(100)

    if (statusFilter) invQuery = invQuery.eq('status', statusFilter)

    const { data, error } = await invQuery
    if (error) {
      let fallback = db
        .from('subscription_invoices')
        .select(`
          id, tenant_id, period, amount, status, midtrans_order_id,
          redirect_url, payment_type, paid_at, created_at,
          tenant:tenants!inner(name, platform, slug),
          plan:subscription_plans(tier_display_name)
        `)
        .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
        .order('created_at', { ascending: false })
        .limit(100)
      if (statusFilter) fallback = fallback.eq('status', statusFilter)
      const fbRes = await fallback
      invoices = (fbRes.data ?? []) as unknown as InvoiceListRow[]
    } else {
      invoices = (data ?? []) as unknown as InvoiceListRow[]
    }
  } else {
    let query = db
      .from('tenant_subscriptions')
      .select(`
        id, tenant_id, status, trial_ends_at,
        current_period_end, grace_period_ends_at, cancelled_at,
        tenant:tenants!inner(name, platform, slug),
        plan:subscription_plans(tier_display_name, price_monthly)
      `)
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .order('created_at', { ascending: false })

    if (statusFilter) query = query.eq('status', statusFilter)

    const { data } = await query
    subscriptions = (data ?? []) as Array<Record<string, unknown>>
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Subscriptions &amp; Invoices
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {activeTab === 'invoices'
              ? `${invoices.length} invoice · Stock & LMS`
              : `${subscriptions.length} subscription · Stock & LMS`}
          </p>
        </div>
        <TabSwitcher activeTab={activeTab} />
      </div>

      {activeTab === 'subscriptions' ? (
        <>
          <div className="flex gap-2 flex-wrap">
            {['', 'active', 'trial', 'past_due', 'cancelled', 'expired'].map((s) => (
              <Link
                key={s || 'all'}
                href={s ? `/dashboard/subscriptions?status=${s}` : '/dashboard/subscriptions'}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  statusFilter === s
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
                }`}
              >
                {s ? getStatusMeta(TENANT_STATUS_META, s).label : 'Semua'}
              </Link>
            ))}
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[660px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-3 text-left font-medium">Tenant</th>
                    <th className="px-4 py-3 text-left font-medium">Portal</th>
                    <th className="px-4 py-3 text-left font-medium">Plan</th>
                    <th className="px-4 py-3 text-left font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Berakhir</th>
                  </tr>
                </thead>
                <tbody>
                  {subscriptions.map((sub) => {
                    const tenant = sub.tenant as { name?: string; platform?: string } | null
                    const plan = sub.plan as { tier_display_name?: string; price_monthly?: number } | null
                    const endDate = resolveSubscriptionEndDate({
                      status: String(sub.status ?? ''),
                      trial_ends_at: (sub.trial_ends_at as string | null) ?? null,
                      current_period_end: (sub.current_period_end as string | null) ?? null,
                    })
                    const daysLeft = endDate ? differenceInDays(new Date(endDate), now) : null
                    const statusMeta = getStatusMeta(TENANT_STATUS_META, String(sub.status ?? ''))
                    const platformMeta = getPlatformMeta(tenant?.platform)
                    return (
                      <tr
                        key={sub.id as string}
                        className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <Link
                            href={`/dashboard/tenants/${sub.tenant_id as string}`}
                            className="font-medium text-foreground hover:text-primary"
                          >
                            {tenant?.name ?? '-'}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            label={getPlatformShortLabel(tenant?.platform)}
                            tone={platformMeta?.tone ?? 'neutral'}
                          />
                        </td>
                        <td className="px-4 py-3 text-foreground">
                          {plan?.tier_display_name ?? '-'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                          {safeFormat(endDate, 'd MMM yyyy')}
                          {daysLeft !== null ? ` (${daysLeft} hr)` : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {subscriptions.length === 0 && (
              <p className="py-12 text-center text-sm text-muted-foreground">Tidak ada data subscription.</p>
            )}
          </div>
        </>
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[700px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-3 text-left font-medium">Tenant</th>
                  <th className="px-4 py-3 text-left font-medium">Order Ref</th>
                  <th className="px-4 py-3 text-right font-medium">Nominal</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const statusMeta = getStatusMeta(INVOICE_STATUS_META, inv.status)
                  return (
                    <tr
                      key={inv.id}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/tenants/${inv.tenant_id}`}
                          className="font-medium text-foreground hover:text-primary"
                        >
                          {inv.tenant?.name ?? '-'}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">
                        {resolveInvoiceRef(inv)}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                        {formatRupiah(inv.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <InvoiceActions
                          invoiceId={inv.id}
                          status={inv.status}
                          paymentUrl={resolveInvoicePaymentUrl(inv)}
                          compact
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {invoices.length === 0 && (
            <p className="py-12 text-center text-sm text-muted-foreground">Tidak ada data invoice.</p>
          )}
        </div>
      )}
    </div>
  )
}

function TabSwitcher({ activeTab }: { activeTab: 'subscriptions' | 'invoices' }) {
  return (
    <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1 w-fit">
      <Link
        href="/dashboard/subscriptions"
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
          activeTab === 'subscriptions'
            ? 'bg-card text-foreground shadow-xs border border-border'
            : 'text-muted-foreground hover:text-foreground border border-transparent'
        }`}
      >
        <CreditCard size={13} /> Langganan
      </Link>
      <Link
        href="/dashboard/subscriptions?tab=invoices"
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
          activeTab === 'invoices'
            ? 'bg-card text-foreground shadow-xs border border-border'
            : 'text-muted-foreground hover:text-foreground border border-transparent'
        }`}
      >
        <ReceiptText size={13} /> Invoices
      </Link>
    </div>
  )
}
