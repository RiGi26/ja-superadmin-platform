import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isCoreE1Mode, readCoreE1AuditLogs } from '@/lib/superadmin-e1-read'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { Activity } from 'lucide-react'
import { StatusPill } from '@/components/dashboard/StatusPill'
import {
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function AuditPage() {
  const session = await requireSuperadminPage()

  if (isCoreE1Mode()) {
    const res = await readCoreE1AuditLogs(session.userId, { page: 1, pageSize: 50 })

    return (
      <div className="space-y-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Audit Log</h1>
            <StatusPill label="Append-Only Core E1" tone="success" dot className="text-[11px]" />
          </div>
          <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {res.ok ? `${res.data.total} entri audit tercatat` : 'superadmin_ops_private.audit_logs'}
          </p>
        </div>

        {!res.ok ? (
          <CoreE1ErrorBanner error={res.error} missingRpc={res.missingRpc} />
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[680px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-3 text-left font-medium">Aksi &amp; Target</th>
                    <th className="px-4 py-3 text-left font-medium">Alasan</th>
                    <th className="px-4 py-3 text-left font-medium">Hasil</th>
                    <th className="px-4 py-3 text-right font-medium">Waktu</th>
                  </tr>
                </thead>
                <tbody>
                  {res.data.items.map((ev) => (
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {res.data.items.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center px-4">
                <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                  <Activity size={26} className="text-muted-foreground/60" />
                </div>
                <p className="text-base font-medium text-foreground">Belum ada audit log</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                  Setiap aksi operasional operator akan tercatat secara append-only di Core E1.
                </p>
              </div>
            )}
          </div>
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
