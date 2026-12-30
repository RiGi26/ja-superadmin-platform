import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isCoreE1Mode, readCoreE1Companies } from '@/lib/superadmin-e1-read'
import { readPortalPresenceSnapshot } from '@/lib/portal-presence'
import { formatRelativeActivity } from '@/lib/portal-presence-shared'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { RefreshButton } from '@/components/dashboard/RefreshButton'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import Link from 'next/link'
import { ExternalLink, FolderX } from 'lucide-react'
import { TenantSearchInput } from '@/components/dashboard/TenantSearchInput'
import { StatusPill, TENANT_STATUS_META, getStatusMeta } from '@/components/dashboard/StatusPill'
import {
  ACTIVE_PLATFORM_KEYS,
  DASHBOARD_PLATFORMS,
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'

interface SearchParams { platform?: string; status?: string; q?: string; page?: string }

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function TenantsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const session = await requireSuperadminPage()
  const params = await searchParams
  const platform = isActivePlatform(params.platform) ? params.platform : ''
  const status = params.status ?? ''
  const q = params.q ?? ''
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1)
  const pageSize = 20

  const buildUrl = (overrides: Record<string, string>) => {
    const p = { platform, status, q, page: String(page), ...overrides }
    const qs = Object.entries(p)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
    return `/dashboard/tenants${qs ? `?${qs}` : ''}`
  }

  if (isCoreE1Mode()) {
    const [res, presenceSnapshot] = await Promise.all([
      readCoreE1Companies(session.userId, {
        search: q,
        product: platform,
        status,
        page,
        pageSize,
      }),
      readPortalPresenceSnapshot(session.userId, 5),
    ])

    const presenceByCompany = new Map(
      presenceSnapshot.items
        .filter((i) => i.companyId)
        .map((i) => [i.companyId!, i]),
    )
    const nowMs = Date.parse(presenceSnapshot.checkedAt)

    if (!res.ok) {
      return (
        <div className="space-y-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Companies &amp; Workspaces</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Core E1 · Business (Stock) &amp; Learn (LMS)</p>
          </div>
          <CoreE1ErrorBanner error={res.error} missingRpc={res.missingRpc} />
        </div>
      )
    }

    const { items, total } = res.data
    const totalPages = Math.ceil(total / pageSize)

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">Companies &amp; Workspaces</h1>
              <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
              <StatusPill
                label={`${presenceSnapshot.summary.totalOnlineCompanies} online`}
                tone={presenceSnapshot.summary.totalOnlineCompanies > 0 ? 'success' : 'neutral'}
                dot={presenceSnapshot.summary.totalOnlineCompanies > 0}
                className="text-[11px]"
              />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
              {total} company ditemukan · Business (Stock) &amp; Learn (LMS)
            </p>
          </div>
          <RefreshButton label="Refresh Aktivitas" />
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <TenantSearchInput defaultValue={q} platform={platform} status={status} />
          <div className="flex gap-2 flex-wrap">
            <Link
              href={buildUrl({ platform: '', page: '1' })}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                platform === ''
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              Semua Portal
            </Link>
            {DASHBOARD_PLATFORMS.map((p) => (
              <Link
                key={p.key}
                href={buildUrl({ platform: p.key, page: '1' })}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  platform === p.key
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {p.shortLabel}
              </Link>
            ))}
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          {['', 'active', 'inactive', 'retired'].map((s) => (
            <Link
              key={s || 'all'}
              href={buildUrl({ status: s, page: '1' })}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                status === s
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {s ? getStatusMeta(TENANT_STATUS_META, s).label : 'Semua Status'}
            </Link>
          ))}
        </div>

        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          {/* Mobile stacked cards (390px) */}
          <div className="divide-y divide-border/60 md:hidden">
            {items.map((item) => {
              const statusMeta = getStatusMeta(TENANT_STATUS_META, item.company_status)
              return (
                <div key={item.company_id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-foreground">{item.display_name}</p>
                      <p className="text-xs text-muted-foreground font-mono break-all">
                        {item.owner_email ?? '-'}
                      </p>
                    </div>
                    <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(() => {
                      const p = presenceByCompany.get(item.company_id)
                      if (!p) return null
                      return (
                        <>
                          {p.business?.onlineNow ? (
                            <StatusPill label={`Online Business (${p.business.activeUsers})`} tone="info" dot className="text-[10px]" />
                          ) : null}
                          {p.learn?.onlineNow ? (
                            <StatusPill label="Online Learn" tone="success" dot className="text-[10px]" />
                          ) : null}
                        </>
                      )
                    })()}
                    {item.portals.map((pt) => {
                      const pm = getPlatformMeta(pt)
                      return (
                        <StatusPill
                          key={pt}
                          label={getPlatformShortLabel(pt)}
                          tone={pm?.tone ?? 'neutral'}
                          className="text-[10px]"
                        />
                      )
                    })}
                    {item.stock_delivery_state === 'pending' ? (
                      <StatusPill label="Delivery Pending" tone="danger" dot className="text-[10px]" />
                    ) : null}
                    {item.stock_scheduled_plan_id ? (
                      <StatusPill label="Jadwal Turun" tone="warning" className="text-[10px]" />
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {item.stock_plan_name ?? 'Belum langganan'} · Login:{' '}
                      {safeFormat(item.owner_last_sign_in_at, 'd MMM')}
                    </span>
                    <Link
                      href={`/dashboard/tenants/${item.company_id}`}
                      className="inline-flex items-center gap-1 min-h-10 px-2 font-semibold text-primary hover:underline"
                    >
                      360 <ExternalLink size={12} />
                    </Link>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[820px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-3 text-left font-medium">Company &amp; Owner</th>
                  <th className="px-4 py-3 text-left font-medium">Portal</th>
                  <th className="px-4 py-3 text-left font-medium">Paket Business</th>
                  <th className="px-4 py-3 text-left font-medium">Aktivitas</th>
                  <th className="px-4 py-3 text-left font-medium">Delivery</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Login Terakhir</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const statusMeta = getStatusMeta(TENANT_STATUS_META, item.company_status)
                  return (
                    <tr
                      key={item.company_id}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{item.display_name}</p>
                        <p className="text-xs text-muted-foreground font-mono">
                          {item.owner_email ?? '-'}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {item.portals.length === 0 ? (
                            <span className="text-xs text-muted-foreground">-</span>
                          ) : (
                            item.portals.map((pt) => {
                              const pm = getPlatformMeta(pt)
                              return (
                                <StatusPill
                                  key={pt}
                                  label={getPlatformShortLabel(pt)}
                                  tone={pm?.tone ?? 'neutral'}
                                />
                              )
                            })
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {item.stock_plan_name ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-medium text-foreground">{item.stock_plan_name}</span>
                              {item.stock_scheduled_plan_id ? (
                                <StatusPill label="Jadwal turun" tone="warning" className="text-[10px] px-1.5 py-0" />
                              ) : null}
                            </div>
                            <p className="text-muted-foreground tabular-nums">
                              {item.stock_expires_at ? `s.d. ${safeFormat(item.stock_expires_at, 'd MMM yyyy')}` : item.stock_sub_status ?? '-'}
                            </p>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Belum berlangganan</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {(() => {
                          const p = presenceByCompany.get(item.company_id)
                          if (!p) {
                            return <span className="text-muted-foreground">-</span>
                          }
                          return (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1 flex-wrap">
                                {p.business?.onlineNow ? (
                                  <StatusPill label="Business" tone="info" dot className="text-[10px] px-1.5 py-0" />
                                ) : null}
                                {p.learn?.onlineNow ? (
                                  <StatusPill label="Learn" tone="success" dot className="text-[10px] px-1.5 py-0" />
                                ) : null}
                                {!p.onlineAny ? (
                                  <span className="text-muted-foreground">Idle</span>
                                ) : null}
                              </div>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {formatRelativeActivity(p.lastSeenAt, nowMs)}
                              </p>
                            </div>
                          )
                        })()}
                      </td>
                      <td className="px-4 py-3">
                        {item.stock_delivery_state ? (
                          <StatusPill
                            label={item.stock_delivery_state}
                            tone={
                              item.stock_delivery_state === 'active'
                                ? 'success'
                                : item.stock_delivery_state === 'pending'
                                  ? 'danger'
                                  : 'neutral'
                            }
                            dot
                          />
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                        {safeFormat(item.owner_last_sign_in_at, 'd MMM yyyy')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/dashboard/tenants/${item.company_id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          360 <ExternalLink size={12} />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {items.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center px-4">
              <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                <FolderX size={26} className="text-muted-foreground/60" />
              </div>
              <p className="text-base font-medium text-foreground">Tidak ada company ditemukan</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                Coba ubah filter portal, status, atau kata kunci pencarian.
              </p>
            </div>
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span className="tabular-nums">
              Halaman {page} dari {totalPages}
            </span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link
                  href={buildUrl({ page: String(page - 1) })}
                  className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground hover:bg-muted transition-colors text-xs font-medium"
                >
                  Sebelumnya
                </Link>
              )}
              {page < totalPages && (
                <Link
                  href={buildUrl({ page: String(page + 1) })}
                  className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground hover:bg-muted transition-colors text-xs font-medium"
                >
                  Berikutnya
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  // Legacy DB read-only fallback
  const db = createAdminClient()
  let query = db
    .from('tenants')
    .select('id, name, slug, platform, status, plan_tier, created_at', { count: 'exact' })
    .in('platform', [...ACTIVE_PLATFORM_KEYS])
    .order('created_at', { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1)

  if (platform) query = query.eq('platform', platform)
  if (status) query = query.eq('status', status)
  if (q) query = query.or(`name.ilike.%${q}%,slug.ilike.%${q}%`)

  const { data: tenants, count } = await query
  const totalPages = Math.ceil((count ?? 0) / pageSize)

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Semua Tenant</h1>
          <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {count ?? 0} tenant ditemukan · Business (Stock) &amp; Learn (LMS)
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <TenantSearchInput defaultValue={q} platform={platform} status={status} />
        <div className="flex gap-2 flex-wrap">
          <Link
            href={buildUrl({ platform: '', page: '1' })}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              platform === ''
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
            }`}
          >
            Semua Portal
          </Link>
          {DASHBOARD_PLATFORMS.map((p) => (
            <Link
              key={p.key}
              href={buildUrl({ platform: p.key, page: '1' })}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                platform === p.key
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
              }`}
            >
              {p.shortLabel}
            </Link>
          ))}
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        {['', 'active', 'trial', 'suspended', 'cancelled'].map((s) => (
          <Link
            key={s || 'all'}
            href={buildUrl({ status: s, page: '1' })}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              status === s
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
            }`}
          >
            {s ? getStatusMeta(TENANT_STATUS_META, s).label : 'Semua Status'}
          </Link>
        ))}
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-4 py-3 text-left font-medium">Tenant</th>
                <th className="px-4 py-3 text-left font-medium">Portal</th>
                <th className="px-4 py-3 text-left font-medium">Plan</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Dibuat</th>
                <th className="px-4 py-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {(tenants ?? []).map((t) => {
                const statusMeta = getStatusMeta(TENANT_STATUS_META, t.status)
                const platformMeta = getPlatformMeta(t.platform)
                return (
                  <tr
                    key={t.id}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{t.name}</p>
                      <p className="text-xs text-muted-foreground font-mono">{t.slug}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={getPlatformShortLabel(t.platform)}
                        tone={platformMeta?.tone ?? 'neutral'}
                      />
                    </td>
                    <td className="px-4 py-3 text-foreground capitalize">{t.plan_tier ?? '-'}</td>
                    <td className="px-4 py-3">
                      <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                      {safeFormat(t.created_at, 'd MMM yyyy')}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/dashboard/tenants/${t.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        Detail <ExternalLink size={12} />
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {(!tenants || tenants.length === 0) && (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
              <FolderX size={26} className="text-muted-foreground/60" />
            </div>
            <p className="text-base font-medium text-foreground">Tidak ada data ditemukan</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              Coba ubah filter portal, status, atau kata kunci pencarian.
            </p>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span className="tabular-nums">
            Halaman {page} dari {totalPages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link
                href={buildUrl({ page: String(page - 1) })}
                className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground hover:bg-muted transition-colors text-xs font-medium"
              >
                Sebelumnya
              </Link>
            )}
            {page < totalPages && (
              <Link
                href={buildUrl({ page: String(page + 1) })}
                className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground hover:bg-muted transition-colors text-xs font-medium"
              >
                Berikutnya
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
