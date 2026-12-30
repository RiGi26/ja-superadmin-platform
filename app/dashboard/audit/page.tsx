import Link from 'next/link'
import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  isCoreE1Mode,
  readCoreE1AuditLogs,
  readCoreE1AuditLogsV2,
} from '@/lib/superadmin-e1-read'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { AuditMetadataButton } from '@/components/dashboard/AuditMetadataButton'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { Activity, Download, Search } from 'lucide-react'
import { StatusPill } from '@/components/dashboard/StatusPill'
import {
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'

interface SearchParams {
  action?: string
  outcome?: string
  target_type?: string
  q?: string
  page?: string
}

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const session = await requireSuperadminPage()
  const params = await searchParams
  const action = (params.action ?? '').trim()
  const outcome = (params.outcome ?? '').trim()
  const targetType = (params.target_type ?? '').trim()
  const q = (params.q ?? '').trim()
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1)
  const pageSize = 25

  const buildUrl = (overrides: Record<string, string>) => {
    const merged = { action, outcome, target_type: targetType, q, page: String(page), ...overrides }
    const qs = Object.entries(merged)
      .filter(([k, v]) => v && !(k === 'page' && v === '1'))
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
    return `/dashboard/audit${qs ? `?${qs}` : ''}`
  }

  const exportQs = Object.entries({ action, outcome, target_type: targetType, q })
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')

  if (isCoreE1Mode()) {
    const v2 = await readCoreE1AuditLogsV2(session.userId, {
      action,
      outcome,
      targetType,
      search: q,
      page,
      pageSize,
    })

    const fallbackV1 = !v2.ok && v2.missingRpc
      ? await readCoreE1AuditLogs(session.userId, { page, pageSize })
      : null

    const effectiveOk = v2.ok || Boolean(fallbackV1?.ok)
    const items = v2.ok ? v2.data.items : fallbackV1?.ok ? fallbackV1.data.items : []
    const total = v2.ok ? v2.data.total : fallbackV1?.ok ? fallbackV1.data.total : 0
    const actionOptions = v2.ok ? v2.data.actions : []
    const targetOptions = v2.ok ? v2.data.target_types : []
    const totalPages = Math.max(1, Math.ceil(total / pageSize))

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">Audit Log</h1>
              <StatusPill label="Append-Only Core E1" tone="success" dot className="text-[11px]" />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
              {effectiveOk ? `${total} entri audit tercatat` : 'superadmin_ops_private.audit_logs'}
            </p>
          </div>
          {effectiveOk ? (
            <a
              href={`/api/admin/audit/export${exportQs ? `?${exportQs}` : ''}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 min-h-11 sm:min-h-9 text-xs font-semibold text-foreground hover:bg-muted transition-colors w-full sm:w-auto"
            >
              <Download size={14} /> Ekspor CSV
            </a>
          ) : null}
        </div>

        {!effectiveOk ? (
          <CoreE1ErrorBanner
            error={v2.ok ? '' : v2.error}
            missingRpc={v2.ok ? false : v2.missingRpc}
          />
        ) : (
          <>
            {v2.ok ? (
              <form method="GET" action="/dashboard/audit" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <div className="relative lg:col-span-2">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    name="q"
                    defaultValue={q}
                    placeholder="Cari target ID, alasan, aksi…"
                    aria-label="Cari audit log"
                    className="w-full min-h-11 sm:min-h-9 rounded-lg border border-input bg-card pl-9 pr-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground"
                  />
                </div>
                <select
                  name="action"
                  defaultValue={action}
                  aria-label="Filter aksi"
                  className="min-h-11 sm:min-h-9 rounded-lg border border-input bg-card px-3 text-base sm:text-sm text-foreground"
                >
                  <option value="">Semua Aksi</option>
                  {actionOptions.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                <select
                  name="outcome"
                  defaultValue={outcome}
                  aria-label="Filter hasil"
                  className="min-h-11 sm:min-h-9 rounded-lg border border-input bg-card px-3 text-base sm:text-sm text-foreground"
                >
                  <option value="">Semua Hasil</option>
                  {['ok', 'noop', 'denied', 'failed'].map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <select
                    name="target_type"
                    defaultValue={targetType}
                    aria-label="Filter tipe target"
                    className="min-h-11 sm:min-h-9 flex-1 rounded-lg border border-input bg-card px-2.5 text-base sm:text-sm text-foreground"
                  >
                    <option value="">Target</option>
                    {targetOptions.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="min-h-11 sm:min-h-9 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 shrink-0"
                  >
                    Filter
                  </button>
                </div>
              </form>
            ) : null}

            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
              {/* Mobile stacked cards */}
              <div className="divide-y divide-border/60 md:hidden">
                {items.map((ev) => (
                  <div key={ev.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-mono text-xs font-medium text-foreground break-all">{ev.action}</p>
                      <StatusPill
                        label={ev.outcome}
                        tone={ev.outcome === 'ok' ? 'success' : ev.outcome === 'failed' || ev.outcome === 'denied' ? 'danger' : 'warning'}
                      />
                    </div>
                    <p className="text-xs text-foreground">{ev.reason}</p>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="font-mono truncate">
                        {ev.target_type}:{ev.target_id.slice(0, 10)} · {safeFormat(ev.created_at, 'd MMM HH:mm')}
                      </span>
                      <AuditMetadataButton
                        action={ev.action}
                        reason={ev.reason}
                        actorSubject={ev.actor_subject}
                        targetType={ev.target_type}
                        targetId={ev.target_id}
                        metadata={ev.metadata}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm min-w-[740px]">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                      <th className="px-4 py-3 text-left font-medium">Aksi &amp; Target</th>
                      <th className="px-4 py-3 text-left font-medium">Alasan</th>
                      <th className="px-4 py-3 text-left font-medium">Hasil</th>
                      <th className="px-4 py-3 text-right font-medium">Waktu</th>
                      <th className="px-4 py-3 text-right font-medium">Metadata</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((ev) => (
                      <tr key={ev.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-mono text-xs font-medium text-foreground">{ev.action}</p>
                          <p className="text-[11px] text-muted-foreground font-mono">
                            {ev.target_type}:{ev.target_id.slice(0, 12)} · {ev.actor_role}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-foreground max-w-xs">{ev.reason}</td>
                        <td className="px-4 py-3">
                          <StatusPill
                            label={ev.outcome}
                            tone={ev.outcome === 'ok' ? 'success' : ev.outcome === 'failed' || ev.outcome === 'denied' ? 'danger' : 'warning'}
                          />
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                          {safeFormat(ev.created_at, 'd MMM yyyy HH:mm')}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <AuditMetadataButton
                            action={ev.action}
                            reason={ev.reason}
                            actorSubject={ev.actor_subject}
                            targetType={ev.target_type}
                            targetId={ev.target_id}
                            metadata={ev.metadata}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {items.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-center px-4">
                  <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                    <Activity size={26} className="text-muted-foreground/60" />
                  </div>
                  <p className="text-base font-medium text-foreground">Belum ada audit log</p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                    Setiap aksi operasional dan sesi login operator akan tercatat append-only di Core E1.
                  </p>
                </div>
              )}
            </div>

            {totalPages > 1 ? (
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span className="tabular-nums">
                  Halaman {page} dari {totalPages}
                </span>
                <div className="flex gap-2">
                  {page > 1 ? (
                    <Link
                      href={buildUrl({ page: String(page - 1) })}
                      className="px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center rounded-lg bg-card border border-border text-foreground hover:bg-muted text-xs font-medium"
                    >
                      Sebelumnya
                    </Link>
                  ) : null}
                  {page < totalPages ? (
                    <Link
                      href={buildUrl({ page: String(page + 1) })}
                      className="px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center rounded-lg bg-card border border-border text-foreground hover:bg-muted text-xs font-medium"
                    >
                      Berikutnya
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    )
  }

  // Legacy DB fallback
  const db = createAdminClient()
  const { data: events } = await db
    .from('subscription_events')
    .select('id, event_type, payload, created_at, tenant:tenants(name, platform)')
    .order('created_at', { ascending: false })
    .limit(50)

  const filteredEvents = (events ?? []).filter((ev: Record<string, unknown>) => {
    const tenant = ev.tenant as { platform?: string } | null
    return !tenant?.platform || isActivePlatform(tenant.platform)
  })

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Audit Log</h1>
        <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
          {filteredEvents.length} event terbaru · Stock &amp; LMS
        </p>
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-4 py-3 text-left font-medium">Tenant</th>
                <th className="px-4 py-3 text-left font-medium">Event</th>
                <th className="px-4 py-3 text-right font-medium">Waktu</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvents.map((ev: Record<string, unknown>) => {
                const tenant = ev.tenant as { name?: string; platform?: string } | null
                const platformMeta = getPlatformMeta(tenant?.platform)
                return (
                  <tr
                    key={ev.id as string}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-foreground">{tenant?.name ?? '-'}</span>
                        {tenant?.platform ? (
                          <StatusPill
                            label={getPlatformShortLabel(tenant.platform)}
                            tone={platformMeta?.tone ?? 'neutral'}
                            className="text-[10px] px-1.5 py-0"
                          />
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                      {ev.event_type as string}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                      {safeFormat(ev.created_at as string, 'd MMM yyyy HH:mm')}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {filteredEvents.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
              <Activity size={26} className="text-muted-foreground/60" />
            </div>
            <p className="text-base font-medium text-foreground">Tidak ada data ditemukan</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              Belum ada audit log yang tercatat saat ini.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
