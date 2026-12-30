import Link from 'next/link'
import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isCoreE1Mode, readCoreE1Overview } from '@/lib/superadmin-e1-read'
import { readPortalPresenceSnapshot } from '@/lib/portal-presence'
import { normalizeDuitkuStockOrderRef } from '@/lib/superadmin-hub-bridge'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { PortalPresencePanel } from '@/components/dashboard/PortalPresencePanel'
import { OpsActionDialog } from '@/components/dashboard/OpsActionDialog'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  INVOICE_STATUS_META,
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
  GraduationCap,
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

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function DashboardPage() {
  const session = await requireSuperadminPage()

  if (isCoreE1Mode()) {
    const [res, presenceSnapshot] = await Promise.all([
      readCoreE1Overview(session.userId),
      readPortalPresenceSnapshot(session.userId, 5),
    ])
    if (!res.ok) {
      return (
        <div className="space-y-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              Overview Operasional (Core E1)
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Sumber data tunggal Webzoka Business &amp; Webzoka Learn
            </p>
          </div>
          <CoreE1ErrorBanner error={res.error} missingRpc={res.missingRpc} />
        </div>
      )
    }

    const ov = res.data
    const now = new Date()
    const canWrite = session.role === 'superadmin'
    const actionCount =
      ov.business.expiring_7d + ov.invoices.pending_count + ov.business.delivery_pending

    return (
      <div className="space-y-6">
        {!session.mfaVerified ? (
          <div className="rounded-xl border border-[#f3deb8] bg-[#fff6e9] dark:border-amber-800/70 dark:bg-amber-950/40 px-4 py-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#8a591c] dark:text-amber-200 leading-relaxed">
              Sesi Anda masih <span className="font-mono font-semibold">AAL1</span>. Aktifkan MFA TOTP agar bisa menjalankan aksi recovery (retry aktivasi, reconcile Duitku, kelola operator) dan siap mewajibkan AAL2 penuh.
            </p>
            <Link
              href="/mfa?next=/dashboard"
              className="inline-flex items-center justify-center rounded-lg bg-[#8a591c] text-white px-3.5 py-2 min-h-10 sm:min-h-8 text-xs font-semibold hover:opacity-90 shrink-0"
            >
              Atur / Verifikasi MFA
            </Link>
          </div>
        ) : null}

        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Overview Operasional
              </h1>
              <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              Ringkasan ekosistem Webzoka · Portal Business (Stock) &amp; Portal Learn (LMS)
            </p>
          </div>
          <Link
            href="/dashboard/ops"
            className="inline-flex items-center justify-center rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors w-fit"
          >
            Buka Ops Monitor
          </Link>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Company Aktif',
              value: ov.companies.active,
              icon: Building2,
              iconWrap: 'bg-[#edf7f0] text-[#275b45] dark:bg-emerald-950/70 dark:text-emerald-300',
              trend:
                ov.companies.new_this_month > 0
                  ? `+${ov.companies.new_this_month} bulan ini`
                  : `${ov.companies.total} total`,
              tone: 'success' as const,
            },
            {
              label: 'Business Aktif',
              value: ov.business.active_subscriptions,
              icon: TrendingUp,
              iconWrap: 'bg-[#edf4fc] text-[#1557d6] dark:bg-blue-950/70 dark:text-blue-300',
              trend:
                ov.business.scheduled_downgrade > 0
                  ? `${ov.business.scheduled_downgrade} jadwal turun`
                  : `${ov.business.trial_subscriptions} trial`,
              tone: 'info' as const,
            },
            {
              label: 'Learn Pilot Aktif',
              value: ov.learn_pilot.paid_pilots,
              icon: GraduationCap,
              iconWrap: 'bg-[#edf7f0] text-[#275b45] dark:bg-emerald-950/70 dark:text-emerald-300',
              trend: `${ov.learn_pilot.active_reservations} reservasi`,
              tone: 'success' as const,
            },
            {
              label: 'Pending / Delivery',
              value: ov.invoices.pending_count + ov.business.delivery_pending,
              icon: ReceiptText,
              iconWrap: 'bg-[#fff6e9] text-[#8a591c] dark:bg-amber-950/70 dark:text-amber-300',
              trend:
                ov.business.delivery_pending > 0
                  ? `${ov.business.delivery_pending} outbox`
                  : ov.invoices.pending_count > 0
                    ? `${ov.invoices.pending_count} invoice`
                    : 'Bersih',
              tone:
                ov.business.delivery_pending > 0
                  ? ('danger' as const)
                  : ov.invoices.pending_count > 0
                    ? ('warning' as const)
                    : ('success' as const),
            },
          ].map(({ label, value, icon: Icon, iconWrap, trend, tone }) => (
            <Card key={label} className="bg-card border-border shadow-xs">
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
                  <StatusPill label={trend} tone={tone} className="text-[11px]" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Aktivitas Portal (Near Real-Time) */}
        <PortalPresencePanel initialSnapshot={presenceSnapshot} compact />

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
                Langganan segera berakhir, invoice menunggu pembayaran, dan antrean aktivasi Business
              </p>
            </div>
            <Link
              href="/dashboard/subscriptions?tab=invoices"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline shrink-0"
            >
              Semua invoice <ArrowUpRight size={13} />
            </Link>
          </CardHeader>
          <CardContent>
            {actionCount === 0 ? (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 px-4 py-5">
                <CheckCircle2 size={20} className="text-[#275b45] dark:text-emerald-400 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-foreground">Semua operasional terlihat aman</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Tidak ada langganan kritis, invoice pending, atau delivery aktivasi tertahan.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Clock size={12} /> Segera Expire ({ov.business.expiring_7d})
                    </p>
                    <Link href="/dashboard/subscriptions" className="text-[11px] font-medium text-primary hover:underline">
                      Lihat
                    </Link>
                  </div>
                  {ov.expiring_soon.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">Tidak ada yang expire ≤ 7 hari.</p>
                  ) : (
                    <div className="space-y-2">
                      {ov.expiring_soon.map((item) => {
                        const daysLeft = item.ends_at
                          ? differenceInDays(new Date(item.ends_at), now)
                          : null
                        return (
                          <Link
                            key={item.company_id}
                            href={`/dashboard/tenants/${item.company_id}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 hover:border-primary/40 transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-foreground truncate">
                                {item.company_name ?? 'Company'}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {item.plan_name ?? 'Business'} · {item.status}
                              </p>
                            </div>
                            <StatusPill
                              label={daysLeft !== null && daysLeft <= 0 ? 'Habis' : `${daysLeft ?? '-'} hr`}
                              tone={daysLeft !== null && daysLeft <= 2 ? 'danger' : 'warning'}
                              className="text-[10px] px-1.5 py-0"
                            />
                          </Link>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <ReceiptText size={12} /> Invoice Pending ({ov.invoices.pending_count})
                    </p>
                    <Link href="/dashboard/subscriptions?tab=invoices" className="text-[11px] font-medium text-primary hover:underline">
                      Lihat
                    </Link>
                  </div>
                  {ov.pending_invoices.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">Tidak ada invoice pending.</p>
                  ) : (
                    <div className="space-y-2">
                      {ov.pending_invoices.map((inv) => {
                        const statusMeta = getStatusMeta(INVOICE_STATUS_META, inv.status)
                        return (
                          <div key={inv.id} className="rounded-lg border border-border bg-card px-3 py-2 space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                {inv.company_id ? (
                                  <Link
                                    href={`/dashboard/tenants/${inv.company_id}`}
                                    className="text-xs font-medium text-foreground hover:text-primary truncate block"
                                  >
                                    {inv.company_name ?? 'Company'}
                                  </Link>
                                ) : (
                                  <p className="text-xs font-medium text-foreground truncate">
                                    {inv.company_name ?? 'Company'}
                                  </p>
                                )}
                                <p className="text-[11px] text-muted-foreground tabular-nums">
                                  {inv.order_ref ?? inv.id.slice(0, 8)} · {formatRupiah(inv.amount)}
                                </p>
                              </div>
                              <StatusPill label={statusMeta.label} tone={statusMeta.tone} className="text-[10px] px-1.5 py-0" />
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <InvoiceActions invoiceId={inv.id} status={inv.status} paymentUrl={inv.payment_url} compact />
                              {inv.order_ref && normalizeDuitkuStockOrderRef(inv.order_ref) ? (
                                <OpsActionDialog
                                  action={{
                                    kind: 'reconcile_duitku_invoice',
                                    orderRef: inv.order_ref,
                                    invoiceId: inv.id,
                                    targetLabel: `${inv.order_ref} · ${formatRupiah(inv.amount)}`,
                                  }}
                                  mfaVerified={session.mfaVerified}
                                  canWrite={canWrite}
                                  compact
                                />
                              ) : null}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <AlertTriangle size={12} /> Delivery Pending ({ov.business.delivery_pending})
                    </p>
                    <Link href="/dashboard/ops" className="text-[11px] font-medium text-primary hover:underline">
                      Ops
                    </Link>
                  </div>
                  {ov.pending_deliveries.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">Semua aktivasi sudah ACK.</p>
                  ) : (
                    <div className="space-y-2">
                      {ov.pending_deliveries.map((d) => (
                        <div
                          key={d.delivery_id}
                          className="rounded-lg border border-border bg-card px-3 py-2 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Link
                              href={`/dashboard/tenants/${d.company_id}`}
                              className="min-w-0 hover:text-primary transition-colors"
                            >
                              <p className="text-xs font-medium text-foreground truncate">
                                {d.company_name ?? 'Company'}
                              </p>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                Dibuat {safeFormat(d.created_at, 'd MMM HH:mm')}
                              </p>
                            </Link>
                            <StatusPill label="Pending ACK" tone="danger" className="text-[10px] px-1.5 py-0" />
                          </div>
                          <OpsActionDialog
                            action={{
                              kind: 'retry_stock_activation',
                              companyId: d.company_id,
                              invoiceId: d.invoice_id,
                              targetLabel: `${d.company_name ?? d.company_id} · invoice ${d.invoice_id.slice(0, 8)}`,
                            }}
                            mfaVerified={session.mfaVerified}
                            canWrite={canWrite}
                            compact
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Ringkasan 30 Hari + Audit Terbaru */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="bg-card border-border shadow-xs">
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm font-semibold text-card-foreground">
                  Ringkasan Billing 30 Hari
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Transaksi terverifikasi Core E1 (Business &amp; Learn Pilot)
                </p>
              </div>
              <Link href="/dashboard/subscriptions?tab=invoices" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                Detail <ArrowUpRight size={13} />
              </Link>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between py-1.5 border-b border-border/60">
                <span className="text-muted-foreground">Invoice Lunas (30 hari)</span>
                <span className="font-semibold text-foreground tabular-nums">
                  {ov.invoices.paid_30d_count} ({formatRupiah(ov.invoices.paid_30d_amount)})
                </span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-border/60">
                <span className="text-muted-foreground">Invoice Gagal / Kedaluwarsa (30 hari)</span>
                <span className="font-medium text-foreground tabular-nums">{ov.invoices.failed_30d_count}</span>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <span className="text-muted-foreground">Total Akun Business Terdaftar</span>
                <span className="font-medium text-foreground tabular-nums">{ov.business.total_accounts}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card border-border shadow-xs">
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold text-card-foreground">
                Audit Log Terbaru
              </CardTitle>
              <Link href="/dashboard/audit" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                Semua <ArrowUpRight size={13} />
              </Link>
            </CardHeader>
            <CardContent>
              {ov.recent_audit.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <div className="w-11 h-11 rounded-full bg-muted flex items-center justify-center mb-3">
                    <Activity size={20} className="text-muted-foreground/60" />
                  </div>
                  <p className="text-sm font-medium text-foreground">Belum ada aksi operasional</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                    Aksi ber-audit dari operator Superadmin akan tercatat immutable di sini.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border/60">
                  {ov.recent_audit.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground font-mono truncate">{ev.action}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {ev.target_type} · {ev.actor_role} · {ev.outcome}
                        </p>
                      </div>
                      <p className="text-xs text-muted-foreground shrink-0 tabular-nums">
                        {safeFormat(ev.created_at, 'd MMM HH:mm')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  // Legacy DB read-only fallback (pra-switch env ke Core E1)
  const db = createAdminClient()
  const now = new Date()

  const [
    { data: tenants },
    { data: expiringSoon },
    { data: recentEvents },
    pendingInvoicesRes,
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
  ])

  let pendingInvoices: PendingInvoiceRow[] = []
  let pendingInvoicesTotal = 0
  if (pendingInvoicesRes.error) {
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

  const actionCount = expiringTotal + pendingInvoicesTotal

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
        <Link
          href="/dashboard/ops"
          className="inline-flex items-center justify-center rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted transition-colors w-fit"
        >
          Buka Ops Monitor
        </Link>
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
            trend: pendingInvoicesTotal > 0 ? 'Menunggu' : 'Bersih',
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
              Langganan segera berakhir dan invoice menunggu pembayaran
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
          {actionCount === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 px-4 py-5">
              <CheckCircle2 size={20} className="text-[#275b45] dark:text-emerald-400 shrink-0" />
              <div>
                <p className="text-sm font-medium text-foreground">Semua operasional terlihat aman</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Tidak ada langganan kritis atau invoice pending saat ini.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
