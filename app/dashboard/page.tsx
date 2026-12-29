import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusPill } from '@/components/dashboard/StatusPill'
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
  CalendarClock,
  TrendingUp,
} from 'lucide-react'
import { format, startOfMonth, addDays } from 'date-fns'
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

export default async function DashboardPage() {
  const db = createAdminClient()
  const now = new Date()

  const [
    { data: tenants },
    { data: expiringSoon },
    { data: recentEvents },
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
  ])

  const allTenants = tenants ?? []
  const active = allTenants.filter((t) => t.status === 'active').length
  const trial = allTenants.filter((t) => t.status === 'trial').length
  const monthStart = startOfMonth(now).toISOString()
  const newThisMonth = allTenants.filter((t) => t.created_at >= monthStart).length
  const expiringCount = (expiringSoon ?? []).length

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
            label: 'Baru Bulan Ini',
            value: newThisMonth,
            icon: CalendarClock,
            iconWrap: 'bg-secondary text-accent-foreground',
            trend: 'Bulan berjalan',
            tone: 'neutral' as const,
          },
          {
            label: 'Segera Expire (7hr)',
            value: expiringCount,
            icon: AlertTriangle,
            iconWrap: 'bg-[#fff6e9] text-[#8a591c] dark:bg-amber-950/70 dark:text-amber-300',
            trend: expiringCount > 0 ? 'Perlu dicek' : 'Aman',
            tone: expiringCount > 0 ? ('warning' as const) : ('success' as const),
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
                  <StatusPill
                    label={trend}
                    tone={tone}
                    className="text-[11px]"
                  />
                ) : null}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Breakdown per Portal */}
      <Card className="bg-card border-border shadow-xs">
        <CardHeader className="pb-3 flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold text-card-foreground">
              Breakdown per Portal
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Distribusi tenant aktif di Portal Business dan Portal Learn
            </p>
          </div>
          <Link
            href="/dashboard/tenants"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Lihat semua <ArrowUpRight size={13} />
          </Link>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm min-w-[500px]">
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

      {/* Recent Activity */}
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
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-3">
                <Activity size={22} className="text-muted-foreground/60" />
              </div>
              <p className="text-sm font-medium text-foreground">Belum ada aktivitas</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                Data aktivitas tenant (registrasi, pembayaran, atau perubahan status) akan muncul di sini.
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
                    className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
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
  )
}
