import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  INVOICE_STATUS_META,
  ONBOARDING_STATUS_META,
  StatusPill,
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
  DASHBOARD_PLATFORMS,
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Clock,
  ReceiptText,
  TrendingUp,
} from 'lucide-react'
import { format, startOfMonth, addDays, differenceInDays } from 'date-fns'
import { id as localeId } from 'date-fns/locale'

const EVENT_LABEL: Record<string, string> = {
  trial_started: 'Trial dimulai',
  trial_extended: 'Trial diperpanjang',
  subscription_activated: 'Subscription aktif',
  subscription_extended: 'Subscription diperpanjang',
  subscription_cancelled: 'Subscription dibatalkan',
  payment_received: 'Pembayaran diterima',
  payment_failed: 'Pembayaran gagal',
  plan_changed: 'Plan diubah',
  suspended: 'Ditangguhkan',
  reactivated: 'Diaktifkan kembali',
}

type PendingInvoiceRow = {
  id: string
  tenant_id: string
  amount: number
  status: string
  created_at: string
  gateway_ref?: string | null
  midtrans_order_id?: string | null
  payment_url?: string | null
  redirect_url?: string | null
  tenant: { name?: string; platform?: string } | null
}

type OnboardingQueueRow = {
  id: string
  business_name: string
  owner_email: string
  status: string
  last_error_code: string | null
  updated_at: string
}

export default async function DashboardPage() {
  const db = createAdminClient()
  const now = new Date()

  const [
    { data: tenants },
    { data: expiringSoon },
    { data: recentEvents },
    pendingInvoicesRes,
    onboardingRes,
  ] = await Promise.all([
    db
      .from('tenants')
      .select('id, platform, status, created_at')
      .in('platform', [...ACTIVE_PLATFORM_KEYS]),
    db
      .from('tenant_subscriptions')
      .select('id, tenant_id, status, trial_ends_at, current_period_end, tenant:tenants!inner(name, platform)')
      .in('status', ['trial', 'active'])
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .or(`trial_ends_at.lte.${addDays(now, 7).toISOString()},current_period_end.lte.${addDays(now, 7).toISOString()}`),
    db
      .from('subscription_events')
      .select('id, tenant_id, event_type, created_at, tenant:tenants(name, platform)')
      .order('created_at', { ascending: false })
      .limit(12),
    db
      .from('subscription_invoices')
      .select(
        'id, tenant_id, amount, status, created_at, gateway_ref, midtrans_order_id, payment_url, redirect_url, tenant:tenants!inner(name, platform)',
        { count: 'exact' },
      )
      .in('status', ['unpaid', 'awaiting_payment'])
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .order('created_at', { ascending: false })
      .limit(8),
    db
      .from('customer_onboarding')
      .select('id, business_name, owner_email, status, last_error_code, updated_at', { count: 'exact' })
      .in('status', ['portal_failed', 'needs_attention', 'pending_verification'])
      .order('updated_at', { ascending: false })
      .limit(6),
  ])

  // Fallback jika migrasi Duitku belum dijalankan di Core DB (kolom baru belum ada).
  let pendingInvoices: PendingInvoiceRow[] = []
  let pendingInvoicesTotal = 0
  let invoiceMigrationPending = false
  if (pendingInvoicesRes.error) {
    invoiceMigrationPending = true
    const fallback = await db
      .from('subscription_invoices')
      .select(
        'id, tenant_id, amount, status, created_at, midtrans_order_id, redirect_url, tenant:tenants!inner(name, platform)',
        { count: 'exact' },
      )
      .in('status', ['unpaid', 'awaiting_payment'])
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .order('created_at', { ascending: false })
      .limit(8)
    pendingInvoices = (fallback.data ?? []) as unknown as PendingInvoiceRow[]
    pendingInvoicesTotal = fallback.count ?? pendingInvoices.length
  } else {
    pendingInvoices = (pendingInvoicesRes.data ?? []) as unknown as PendingInvoiceRow[]
    pendingInvoicesTotal = pendingInvoicesRes.count ?? pendingInvoices.length
  }

  const onboardingQueue = (onboardingRes.error ? [] : (onboardingRes.data ?? [])) as OnboardingQueueRow[]
  const onboardingTotal = onboardingRes.error ? 0 : (onboardingRes.count ?? onboardingQueue.length)

  const allTenants = tenants ?? []
  const active = allTenants.filter((t) => t.status === 'active').length
  const trial = allTenants.filter((t) => t.status === 'trial').length
  const monthStart = startOfMonth(now).toISOString()
  const newThisMonth = allTenants.filter((t) => t.created_at >= monthStart).length

  const allExpiringItems = ((expiringSoon ?? []) as Array<{
    id: string
    tenant_id: string
    status: string
    trial_ends_at: string | null
    current_period_end: string | null
    tenant: { name?: string; platform?: string } | null
  }>)
    .map((item) => {
      const endDate = resolveSubscriptionEndDate(item)
      const daysLeft = endDate ? differenceInDays(new Date(endDate), now) : null
      return { ...item, endDate, daysLeft }
    })
    .filter((item) => item.daysLeft !== null && item.daysLeft <= 7)
    .sort((a, b) => (a.daysLeft ?? 99) - (b.daysLeft ?? 99))

  const expiringTotal = allExpiringItems.length
  const expiringItems = allExpiringItems.slice(0, 6)

  const breakdown = DASHBOARD_PLATFORMS.map((p) => ({
    platform: p,
    trial: allTenants.filter((t) => t.platform === p.key && t.status === 'trial').length,
    active: allTenants.filter((t) => t.platform === p.key && t.status === 'active').length,
    suspended: allTenants.filter((t) => t.platform === p.key && t.status === 'suspended').length,
    total: allTenants.filter((t) => t.platform === p.key).length,
  }))

  const filteredEvents = (recentEvents ?? [])
    .filter((ev: Record<string, unknown>) => {
      const tenant = ev.tenant as { platform?: string } | null
      return !tenant?.platform || isActivePlatform(tenant.platform)
    })
    .slice(0, 6)

  const actionCount = expiringTotal + pendingInvoicesTotal + onboardingTotal

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Overview Operasional
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Ringkasan ekosistem Webzoka · Portal Business (Stock) &amp; Portal Learn (LMS)
          </p>
        </div>
        <div className="flex items-center gap-2 pt-2 sm:pt-0">
          <Link
            href="/dashboard/customers/new"
            className="inline-flex items-center justify-center rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
          >
            + Register Stock
          </Link>
          <Link
            href="/dashboard/tenants/new"
            className="inline-flex items-center justify-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            + Buat Tenant LMS
          </Link>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Tenant Aktif',
            value: active,
            icon: Building2,
            iconWrap: 'bg-[#edf7f0] text-[#275b45] dark:bg-emerald-950/70 dark:text-emerald-300',
            trend: newThisMonth > 0 ? `+${newThisMonth} bulan ini` : null,
            tone: 'success' as const,
          },
          {
            label: 'Sedang Trial',
            value: trial,
            icon: TrendingUp,
            iconWrap: 'bg-[#edf4fc] text-[#1557d6] dark:bg-blue-950/70 dark:text-blue-300',
            trend: null,
            tone: 'info' as const,
          },
          {
            label: 'Segera Expire (7hr)',
            value: expiringTotal,
            icon: AlertTriangle,
            iconWrap: 'bg-[#fff6e9] text-[#8a591c] dark:bg-amber-950/70 dark:text-amber-300',
            trend: expiringTotal > 0 ? 'Perlu dicek' : 'Aman',
            tone: expiringTotal > 0 ? ('warning' as const) : ('success' as const),
          },
          {
            label: 'Invoice Pending',
            value: pendingInvoicesTotal,
            icon: ReceiptText,
            iconWrap: 'bg-secondary text-accent-foreground',
            trend: pendingInvoicesTotal > 0 ? 'Cek Duitku' : 'Bersih',
            tone: pendingInvoicesTotal > 0 ? ('info' as const) : ('success' as const),
          },
        ].map(({ label, value, icon: Icon, iconWrap, trend, tone }) => (
          <Card
            key={label}
            className="bg-card border-border shadow-xs transition-all duration-200 hover:border-primary/30"
          >
            <CardContent className="pt-5">
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider">
                  {label}
                </p>
                <span className={`inline-flex size-8 items-center justify-center rounded-lg ${iconWrap}`}>
                  <Icon size={15} />
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
                  {value}
                </p>
                {trend ? (
                  <StatusPill label={trend} tone={tone} className="text-[11px]" />
                ) : null}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Action Queue */}
      <Card className="bg-card border-border shadow-xs">
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm font-semibold text-card-foreground flex items-center gap-2">
              Perlu Tindakan Hari Ini
              <StatusPill
                label={actionCount > 0 ? `${actionCount} item` : 'Aman'}
                tone={actionCount > 0 ? 'warning' : 'success'}
                className="text-[10px] px-1.5 py-0"
              />
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Langganan segera berakhir, invoice menunggu bayar, dan onboarding Stock yang butuh perhatian
            </p>
          </div>
          <Link
            href="/dashboard/subscriptions?tab=invoices"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline shrink-0"
          >
            Semua invoice <ArrowUpRight size={13} />
          </Link>
        </CardHeader>
        <CardContent className="space-y-4">
          {invoiceMigrationPending ? (
            <div className="rounded-lg border border-amber-500/25 bg-[#fff6e9] dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-[#8a591c] dark:text-amber-300">
              Kolom migrasi Duitku belum aktif di Core DB. Jalankan migrasi{' '}
              <code className="font-mono">20261229230000_billing_duitku_gateway.sql</code> di Supabase SQL Editor.
            </div>
          ) : null}

          {actionCount === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 px-4 py-5">
              <CheckCircle2 size={20} className="text-[#275b45] dark:text-emerald-400 shrink-0" />
              <div>
                <p className="text-sm font-medium text-foreground">Semua operasional terlihat aman</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Tidak ada langganan kritis, invoice pending, atau onboarding Stock yang gagal saat ini.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Segera Expire */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Clock size={12} /> Segera Expire ({expiringTotal})
                  </p>
                  <Link href="/dashboard/subscriptions" className="text-[11px] font-medium text-primary hover:underline">
                    Lihat
                  </Link>
                </div>
                {expiringItems.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">Tidak ada yang expire ≤ 7 hari.</p>
                ) : (
                  <div className="space-y-2">
                    {expiringItems.map((item) => (
                      <Link
                        key={item.id}
                        href={`/dashboard/tenants/${item.tenant_id}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 hover:border-primary/40 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-foreground truncate">
                            {item.tenant?.name ?? 'Tenant'}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {getPlatformShortLabel(item.tenant?.platform)} · {item.status}
                          </p>
                        </div>
                        <StatusPill
                          label={
                            item.daysLeft !== null && item.daysLeft <= 0
                              ? 'Habis'
                              : `${item.daysLeft} hr`
                          }
                          tone={item.daysLeft !== null && item.daysLeft <= 2 ? 'danger' : 'warning'}
                          className="text-[10px] px-1.5 py-0"
                        />
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Invoice Pending */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <ReceiptText size={12} /> Invoice Pending ({pendingInvoicesTotal})
                  </p>
                  <Link
                    href="/dashboard/subscriptions?tab=invoices"
                    className="text-[11px] font-medium text-primary hover:underline"
                  >
                    Lihat
                  </Link>
                </div>
                {pendingInvoices.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">Tidak ada invoice pending.</p>
                ) : (
                  <div className="space-y-2">
                    {pendingInvoices.slice(0, 5).map((inv) => {
                      const statusMeta = getStatusMeta(INVOICE_STATUS_META, inv.status)
                      return (
                        <div
                          key={inv.id}
                          className="rounded-lg border border-border bg-card px-3 py-2 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <Link
                                href={`/dashboard/tenants/${inv.tenant_id}`}
                                className="text-xs font-medium text-foreground hover:text-primary truncate block"
                              >
                                {inv.tenant?.name ?? 'Tenant'}
                              </Link>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {resolveInvoiceRef(inv)} · {formatRupiah(inv.amount)}
                              </p>
                            </div>
                            <StatusPill
                              label={statusMeta.label}
                              tone={statusMeta.tone}
                              className="text-[10px] px-1.5 py-0"
                            />
                          </div>
                          <InvoiceActions
                            invoiceId={inv.id}
                            status={inv.status}
                            paymentUrl={resolveInvoicePaymentUrl(inv)}
                            compact
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Onboarding Stock */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <AlertTriangle size={12} /> Onboarding Stock ({onboardingTotal})
                  </p>
                  <Link
                    href="/dashboard/customers/new"
                    className="text-[11px] font-medium text-primary hover:underline"
                  >
                    Tambah
                  </Link>
                </div>
                {onboardingQueue.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">Tidak ada onboarding tertahan.</p>
                ) : (
                  <div className="space-y-2">
                    {onboardingQueue.map((item) => {
                      const statusMeta = getStatusMeta(ONBOARDING_STATUS_META, item.status)
                      return (
                        <Link
                          key={item.id}
                          href={`/dashboard/customers/onboarding/${item.id}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 hover:border-primary/40 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-foreground truncate">
                              {item.business_name}
                            </p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {item.owner_email}
                            </p>
                          </div>
                          <StatusPill
                            label={statusMeta.label}
                            tone={statusMeta.tone}
                            className="text-[10px] px-1.5 py-0"
                          />
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Breakdown per Portal + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="bg-card border-border shadow-xs">
          <CardHeader className="pb-3 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-semibold text-card-foreground">
                Breakdown per Portal
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Distribusi tenant Portal Business &amp; Portal Learn
              </p>
            </div>
            <Link
              href="/dashboard/tenants"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Semua <ArrowUpRight size={13} />
            </Link>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm min-w-[380px]">
              <thead>
                <tr className="text-xs text-muted-foreground uppercase tracking-wider border-b border-border">
                  <th className="pb-2.5 text-left font-medium">Portal</th>
                  <th className="pb-2.5 text-right font-medium">Trial</th>
                  <th className="pb-2.5 text-right font-medium">Aktif</th>
                  <th className="pb-2.5 text-right font-medium">Suspended</th>
                  <th className="pb-2.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.map((row) => (
                  <tr
                    key={row.platform.key}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                  >
                    <td className="py-3.5">
                      <Link
                        href={`/dashboard/tenants?platform=${row.platform.key}`}
                        className="group inline-flex flex-col"
                      >
                        <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
                          {row.platform.label}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {row.platform.description}
                        </span>
                      </Link>
                    </td>
                    <td className="py-3.5 text-right font-medium text-[#1f538d] dark:text-blue-400 tabular-nums">
                      {row.trial}
                    </td>
                    <td className="py-3.5 text-right font-medium text-[#275b45] dark:text-emerald-400 tabular-nums">
                      {row.active}
                    </td>
                    <td className="py-3.5 text-right text-muted-foreground tabular-nums">
                      {row.suspended}
                    </td>
                    <td className="py-3.5 text-right font-semibold text-foreground tabular-nums">
                      {row.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="bg-card border-border shadow-xs">
          <CardHeader className="pb-3 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-semibold text-card-foreground">
              Aktivitas Terbaru
            </CardTitle>
            <Link
              href="/dashboard/audit"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Audit log <ArrowUpRight size={13} />
            </Link>
          </CardHeader>
          <CardContent>
            {filteredEvents.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="w-11 h-11 rounded-full bg-muted flex items-center justify-center mb-3">
                  <Activity size={20} className="text-muted-foreground/60" />
                </div>
                <p className="text-sm font-medium text-foreground">Belum ada aktivitas</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                  Registrasi, pembayaran, dan perubahan status tenant akan muncul di sini.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {filteredEvents.map((ev: Record<string, unknown>) => {
                  const tenant = ev.tenant as { name?: string; platform?: string } | null
                  const platformMeta = getPlatformMeta(tenant?.platform)
                  const eventType = ev.event_type as string
                  return (
                    <div
                      key={ev.id as string}
                      className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="text-sm text-foreground font-medium flex items-center gap-2 flex-wrap">
                          <span className="truncate">{tenant?.name ?? 'Unknown'}</span>
                          {tenant?.platform ? (
                            <StatusPill
                              label={getPlatformShortLabel(tenant.platform)}
                              tone={platformMeta?.tone ?? 'neutral'}
                              className="text-[10px] px-1.5 py-0"
                            />
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {EVENT_LABEL[eventType] ?? eventType}
                        </p>
                      </div>
                      <p className="text-xs text-muted-foreground shrink-0 tabular-nums">
                        {format(new Date(ev.created_at as string), 'd MMM HH:mm', { locale: localeId })}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
