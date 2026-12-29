import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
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

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const activeTab = params.tab === 'invoices' ? 'invoices' : 'subscriptions'
  const statusFilter = params.status ?? ''

  const db = createAdminClient()
  const now = new Date()

  let subscriptions: Array<Record<string, unknown>> = []
  let invoices: InvoiceListRow[] = []
  let migrationNotice = false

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
      migrationNotice = true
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
              ? `${invoices.length} invoice Duitku · Stock & LMS`
              : `${subscriptions.length} subscription · Stock & LMS`}
          </p>
        </div>

        {/* Primary View Tabs */}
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
            <ReceiptText size={13} /> Invoices (Duitku)
          </Link>
        </div>
      </div>

      {migrationNotice ? (
        <div className="rounded-xl border border-amber-500/25 bg-[#fff6e9] dark:bg-amber-950/30 px-4 py-3 text-xs text-[#8a591c] dark:text-amber-300">
          Kolom migrasi Duitku belum terpasang di Supabase Core DB. Jalankan{' '}
          <code className="font-mono">supabase/migrations/core_db/20261229230000_billing_duitku_gateway.sql</code>{' '}
          agar kolom <code className="font-mono">provider</code>, <code className="font-mono">gateway_ref</code>, dan{' '}
          <code className="font-mono">gateway_mode</code> aktif.
        </div>
      ) : null}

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
                    <th className="px-4 py-3 text-left font-medium">Plan</th>
                    <th className="px-4 py-3 text-left font-medium">Status</th>
                    <th className="px-4 py-3 text-left font-medium">Berakhir</th>
                    <th className="px-4 py-3 text-right font-medium">Sisa Hari</th>
                  </tr>
                </thead>
                <tbody>
                  {subscriptions.map((s) => {
                    const tenant = s.tenant as { name?: string; platform?: string; slug?: string } | null
                    const plan = s.plan as { tier_display_name?: string; price_monthly?: number } | null
                    const status = s.status as string
                    const endDate = resolveSubscriptionEndDate({
                      status,
                      trial_ends_at: s.trial_ends_at as string | null,
                      current_period_end: s.current_period_end as string | null,
                    })
                    const daysLeft = endDate ? differenceInDays(new Date(endDate), now) : null
                    const isUrgent =
                      daysLeft !== null && daysLeft <= 3 && ['trial', 'active'].includes(status)
                    const statusMeta = getStatusMeta(TENANT_STATUS_META, status)
                    const platformMeta = getPlatformMeta(tenant?.platform)

                    return (
                      <tr
                        key={s.id as string}
                        className={`border-b border-border/60 last:border-0 transition-colors ${
                          isUrgent
                            ? 'bg-[#fceeee]/60 hover:bg-[#fceeee] dark:bg-red-950/25 dark:hover:bg-red-950/35'
                            : 'hover:bg-muted/40'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <Link
                            href={`/dashboard/tenants/${s.tenant_id as string}`}
                            className="font-medium text-foreground hover:text-primary transition-colors"
                          >
                            {tenant?.name ?? '-'}
                          </Link>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs text-muted-foreground font-mono">
                              {tenant?.slug}
                            </span>
                            {tenant?.platform ? (
                              <StatusPill
                                label={getPlatformShortLabel(tenant.platform)}
                                tone={platformMeta?.tone ?? 'neutral'}
                                className="text-[10px] px-1.5 py-0"
                              />
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {plan?.tier_display_name ?? '-'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                        </td>
                        <td className="px-4 py-3 text-muted-foreground text-xs tabular-nums">
                          {endDate ? format(new Date(endDate), 'd MMM yyyy', { locale: localeId }) : '-'}
                        </td>
                        <td
                          className={`px-4 py-3 text-right text-sm font-medium tabular-nums ${
                            daysLeft !== null && daysLeft <= 3
                              ? 'text-[#974343] dark:text-red-400'
                              : daysLeft !== null && daysLeft <= 7
                                ? 'text-[#8a591c] dark:text-amber-400'
                                : 'text-muted-foreground'
                          }`}
                        >
                          {daysLeft !== null ? `${daysLeft} hari` : '-'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {subscriptions.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center px-4">
                <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                  <CreditCard size={26} className="text-muted-foreground/60" />
                </div>
                <p className="text-base font-medium text-foreground">Tidak ada data ditemukan</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                  Belum ada data subscription yang tersedia saat ini.
                </p>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap">
            {['', 'unpaid', 'awaiting_payment', 'paid', 'failed', 'expired'].map((s) => (
              <Link
                key={s || 'all-inv'}
                href={
                  s
                    ? `/dashboard/subscriptions?tab=invoices&status=${s}`
                    : '/dashboard/subscriptions?tab=invoices'
                }
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  statusFilter === s
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
                }`}
              >
                {s ? getStatusMeta(INVOICE_STATUS_META, s).label : 'Semua'}
              </Link>
            ))}
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[840px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-3 text-left font-medium">Invoice / Order</th>
                    <th className="px-4 py-3 text-left font-medium">Tenant</th>
                    <th className="px-4 py-3 text-left font-medium">Paket</th>
                    <th className="px-4 py-3 text-right font-medium">Nominal</th>
                    <th className="px-4 py-3 text-left font-medium">Status</th>
                    <th className="px-4 py-3 text-left font-medium">Mode</th>
                    <th className="px-4 py-3 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const statusMeta = getStatusMeta(INVOICE_STATUS_META, inv.status)
                    const platformMeta = getPlatformMeta(inv.tenant?.platform)
                    const modeLabel = (inv.gateway_mode ?? 'sandbox').toUpperCase()
                    const paymentUrl = resolveInvoicePaymentUrl(inv)
                    return (
                      <tr
                        key={inv.id}
                        className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <p className="font-mono text-xs font-medium text-foreground">
                            {resolveInvoiceRef(inv)}
                          </p>
                          <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                            {format(new Date(inv.created_at), 'd MMM yyyy HH:mm', { locale: localeId })}
                            {inv.payment_type ? ` · ${inv.payment_type}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/dashboard/tenants/${inv.tenant_id}`}
                            className="font-medium text-foreground hover:text-primary transition-colors"
                          >
                            {inv.tenant?.name ?? '-'}
                          </Link>
                          <div className="mt-0.5">
                            {inv.tenant?.platform ? (
                              <StatusPill
                                label={getPlatformShortLabel(inv.tenant.platform)}
                                tone={platformMeta?.tone ?? 'neutral'}
                                className="text-[10px] px-1.5 py-0"
                              />
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          <p className="text-foreground font-medium">
                            {inv.plan?.tier_display_name ?? '-'}
                          </p>
                          <p className="capitalize mt-0.5">
                            {inv.period === 'yearly' ? 'Tahunan' : 'Bulanan'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-foreground tabular-nums">
                          {formatRupiah(inv.amount)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            label={modeLabel}
                            tone={modeLabel === 'PRODUCTION' ? 'success' : 'neutral'}
                            className="text-[10px] px-1.5 py-0 font-mono"
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <InvoiceActions
                            invoiceId={inv.id}
                            status={inv.status}
                            paymentUrl={paymentUrl}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {invoices.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center px-4">
                <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                  <ReceiptText size={26} className="text-muted-foreground/60" />
                </div>
                <p className="text-base font-medium text-foreground">Belum ada invoice</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                  Transaksi checkout Duitku akan muncul di tab ini beserta tombol Cek Status &amp; Salin Link.
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
