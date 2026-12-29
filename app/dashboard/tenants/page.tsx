import { createAdminClient } from '@/lib/supabase/admin'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { ExternalLink, FolderX, Plus, UserPlus } from 'lucide-react'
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

export default async function TenantsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const platform = isActivePlatform(params.platform) ? params.platform : ''
  const status = params.status ?? ''
  const q = params.q ?? ''
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1)
  const pageSize = 20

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

  const buildUrl = (overrides: Record<string, string>) => {
    const p = { platform, status, q, page: String(page), ...overrides }
    const qs = Object.entries(p)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
    return `/dashboard/tenants${qs ? `?${qs}` : ''}`
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Semua Tenant</h1>
          <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {count ?? 0} tenant ditemukan · Stock &amp; LMS
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" variant="outline" render={<Link href="/dashboard/customers/new" />}>
            <UserPlus size={14} /> Register Stock
          </Button>
          <Button size="sm" render={<Link href="/dashboard/tenants/new" />}>
            <Plus size={14} /> Buat Tenant LMS
          </Button>
        </div>
      </div>

      {/* Filters */}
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
          <span className="hidden sm:inline-block w-px bg-border mx-0.5" aria-hidden="true" />
          {['', 'active', 'trial', 'past_due', 'suspended'].map((s) => (
            <Link
              key={s || 'all-status'}
              href={buildUrl({ status: s, page: '1' })}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                status === s
                  ? 'bg-secondary text-accent-foreground border-primary/30 font-semibold'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
              }`}
            >
              {s ? getStatusMeta(TENANT_STATUS_META, s).label : 'Semua Status'}
            </Link>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-4 py-3 text-left font-medium">Nama</th>
                <th className="px-4 py-3 text-left font-medium">Portal</th>
                <th className="px-4 py-3 text-left font-medium">Plan</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-left font-medium">Dibuat</th>
                <th className="px-4 py-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {(tenants ?? []).map((t: Record<string, unknown>) => {
                const platformKey = t.platform as string | null
                const platformMeta = getPlatformMeta(platformKey)
                const statusMeta = getStatusMeta(TENANT_STATUS_META, t.status as string)
                return (
                  <tr
                    key={t.id as string}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/dashboard/tenants/${t.id}`}
                        className="font-medium text-foreground hover:text-primary transition-colors"
                      >
                        {t.name as string}
                      </Link>
                      <p className="text-xs text-muted-foreground font-mono mt-0.5">
                        {t.slug as string}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={getPlatformShortLabel(platformKey)}
                        tone={platformMeta?.tone ?? 'neutral'}
                      />
                    </td>
                    <td className="px-4 py-3 text-muted-foreground capitalize">
                      {(t.plan_tier as string) ?? '-'}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {format(new Date(t.created_at as string), 'd MMM yyyy', { locale: localeId })}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/dashboard/tenants/${t.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        Detail <ExternalLink size={11} />
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {(tenants ?? []).length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
              <FolderX size={26} className="text-muted-foreground/60" />
            </div>
            <p className="text-base font-medium text-foreground">Tidak ada tenant ditemukan</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              Coba sesuaikan filter pencarian Anda atau buat tenant baru.
            </p>
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          {page > 1 && (
            <Link
              href={buildUrl({ page: String(page - 1) })}
              className="px-3 py-1.5 text-sm bg-card border border-border rounded-lg text-muted-foreground hover:text-foreground transition-colors"
            >
              ← Prev
            </Link>
          )}
          <span className="text-sm text-muted-foreground tabular-nums">
            Halaman {page} dari {totalPages}
          </span>
          {page < totalPages && (
            <Link
              href={buildUrl({ page: String(page + 1) })}
              className="px-3 py-1.5 text-sm bg-card border border-border rounded-lg text-muted-foreground hover:text-foreground transition-colors"
            >
              Next →
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
