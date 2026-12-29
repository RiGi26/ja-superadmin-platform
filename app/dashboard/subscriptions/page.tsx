import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { format, differenceInDays } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { CreditCard } from 'lucide-react'
import { StatusPill, TENANT_STATUS_META, getStatusMeta } from '@/components/dashboard/StatusPill'
import {
  ACTIVE_PLATFORM_KEYS,
  getPlatformMeta,
  getPlatformShortLabel,
} from '@/lib/dashboard-platforms'

interface SearchParams { status?: string }

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const statusFilter = params.status ?? ''

  const db = createAdminClient()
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

  const { data: subscriptions } = await query

  const now = new Date()

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Subscriptions</h1>
        <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
          {(subscriptions ?? []).length} subscription · Stock &amp; LMS
        </p>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2 flex-wrap">
        {['', 'active', 'trial', 'past_due', 'cancelled', 'expired'].map((s) => (
          <Link
            key={s || 'all'}
            href={s ? `?status=${s}` : '/dashboard/subscriptions'}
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
              {(subscriptions ?? []).map((s: Record<string, unknown>) => {
                const tenant = s.tenant as { name?: string; platform?: string; slug?: string } | null
                const plan = s.plan as { tier_display_name?: string; price_monthly?: number } | null
                const status = s.status as string
                const endDate = (
                  status === 'trial'
                    ? (s.trial_ends_at ?? s.current_period_end)
                    : (s.current_period_end ?? s.trial_ends_at)
                ) as string | null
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
        {(subscriptions ?? []).length === 0 && (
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
    </div>
  )
}
