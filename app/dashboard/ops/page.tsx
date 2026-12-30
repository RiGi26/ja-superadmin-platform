import Link from 'next/link'
import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  CORE_E1_HOST,
  extractSupabaseHost,
  isCoreE1Mode,
  readCoreE1OpsMonitor,
} from '@/lib/superadmin-e1-read'
import { probeEcosystemHealth } from '@/lib/ecosystem-health'
import { readPortalPresenceSnapshot } from '@/lib/portal-presence'
import { isHubOpsBridgeConfigured } from '@/lib/superadmin-hub-bridge'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { EcosystemHealthPanel } from '@/components/dashboard/EcosystemHealthPanel'
import { PortalPresencePanel } from '@/components/dashboard/PortalPresencePanel'
import { OpsActionDialog } from '@/components/dashboard/OpsActionDialog'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { Activity, ShieldCheck } from 'lucide-react'
import { StatusPill } from '@/components/dashboard/StatusPill'
import {
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'

export const dynamic = 'force-dynamic'

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function OpsMonitorPage() {
  const session = await requireSuperadminPage()
  const dbHost = extractSupabaseHost() ?? 'belum diset'
  const isCoreE1 = dbHost === CORE_E1_HOST || isCoreE1Mode()
  const canWrite = session.role === 'superadmin'
  const bridgeReady = isHubOpsBridgeConfigured()

  if (isCoreE1Mode()) {
    const [opsRes, healthServices, presenceSnapshot] = await Promise.all([
      readCoreE1OpsMonitor(session.userId, 50),
      probeEcosystemHealth(),
      readPortalPresenceSnapshot(session.userId, 5),
    ])

    const pendingDeliveries = opsRes.ok
      ? opsRes.data.deliveries.filter((d) => d.state === 'pending').length
      : 0
    const pendingAuthority = opsRes.ok
      ? opsRes.data.authority_outbox.filter((o) => !o.acknowledged_at).length
      : 0

    return (
      <div className="space-y-6">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Ops Monitor</h1>
            <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
            <StatusPill
              label={bridgeReady ? 'Recovery Bridge Siap' : 'Bridge Belum Diset'}
              tone={bridgeReady ? 'info' : 'warning'}
              className="text-[11px]"
            />
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            Probe kesehatan ekosistem, antrean delivery aktivasi Business, authority outbox, dan pilot Webzoka Learn C4
          </p>
        </div>

        <PostureCards dbHost={dbHost} isCoreE1={isCoreE1} session={session} />

        <EcosystemHealthPanel initialServices={healthServices} />

        <div id="portal-presence" className="scroll-mt-20">
          <PortalPresencePanel initialSnapshot={presenceSnapshot} />
        </div>

        {!opsRes.ok ? (
          <CoreE1ErrorBanner error={opsRes.error} missingRpc={opsRes.missingRpc} />
        ) : (
          <>
            {/* Delivery Outbox Business */}
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-semibold text-foreground">
                      Delivery Aktivasi Business ({opsRes.data.deliveries.length})
                    </h2>
                    {pendingDeliveries > 0 ? (
                      <StatusPill label={`${pendingDeliveries} pending`} tone="danger" dot className="text-[10px]" />
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>
                      Billing Core E1:{' '}
                      <span className="font-mono text-foreground">
                        {opsRes.data.billing_settings.enabled === true
                          ? 'aktif'
                          : opsRes.data.billing_settings.enabled === false
                            ? 'nonaktif'
                            : '-'}
                      </span>
                    </span>
                    <span>·</span>
                    <span>
                      Mode: <span className="font-mono text-foreground">{opsRes.data.billing_settings.payment_mode ?? '-'}</span>
                    </span>
                  </p>
                </div>
              </div>
              {opsRes.data.deliveries.length === 0 ? (
                <p className="px-5 py-8 text-sm text-muted-foreground">Belum ada catatan delivery.</p>
              ) : (
                <>
                  <div className="divide-y divide-border/60 md:hidden">
                    {opsRes.data.deliveries.map((d) => (
                      <div key={d.delivery_id} className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <Link href={`/dashboard/tenants/${d.company_id}`} className="font-medium text-sm text-foreground hover:text-primary">
                            {d.company_name ?? d.company_id}
                          </Link>
                          <StatusPill
                            label={d.state}
                            tone={d.state === 'active' ? 'success' : d.state === 'pending' ? 'danger' : 'neutral'}
                            dot
                          />
                        </div>
                        <p className="text-xs text-muted-foreground font-mono break-all">
                          {d.delivery_id}
                        </p>
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">ACK: {safeFormat(d.acknowledged_at, 'd MMM HH:mm')}</span>
                          {d.state === 'pending' ? (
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
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm min-w-[680px]">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                          <th className="px-4 py-3 text-left font-medium">Company</th>
                          <th className="px-4 py-3 text-left font-medium">State</th>
                          <th className="px-4 py-3 text-left font-medium">ACK</th>
                          <th className="px-4 py-3 text-right font-medium">Dibuat</th>
                          <th className="px-4 py-3 text-right font-medium">Aksi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opsRes.data.deliveries.map((d) => (
                          <tr key={d.delivery_id} className="border-b border-border/60 last:border-0">
                            <td className="px-4 py-3">
                              <Link href={`/dashboard/tenants/${d.company_id}`} className="font-medium text-foreground hover:text-primary">
                                {d.company_name ?? d.company_id}
                              </Link>
                              <p className="text-[11px] font-mono text-muted-foreground">{d.delivery_id.slice(0, 12)}…</p>
                            </td>
                            <td className="px-4 py-3">
                              <StatusPill
                                label={d.state}
                                tone={d.state === 'active' ? 'success' : d.state === 'pending' ? 'danger' : 'neutral'}
                                dot
                              />
                            </td>
                            <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                              {safeFormat(d.acknowledged_at, 'd MMM yyyy HH:mm')}
                            </td>
                            <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                              {safeFormat(d.created_at, 'd MMM yyyy HH:mm')}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {d.state === 'pending' ? (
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
                              ) : (
                                <span className="text-xs text-muted-foreground">-</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Authority Outbox */}
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 sm:px-5 py-4 border-b border-border flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-semibold text-foreground">
                      Authority Revocation Outbox ({opsRes.data.authority_outbox.length})
                    </h2>
                    {pendingAuthority > 0 ? (
                      <StatusPill label={`${pendingAuthority} belum ACK`} tone="warning" dot className="text-[10px]" />
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Antrean push pencabutan sesi, keanggotaan, dan perubahan peran Core E1 → Webzoka Business
                  </p>
                </div>
              </div>
              {opsRes.data.authority_outbox.length === 0 ? (
                <p className="px-5 py-8 text-sm text-muted-foreground">Belum ada event authority outbox tercatat.</p>
              ) : (
                <>
                  <div className="divide-y divide-border/60 md:hidden">
                    {opsRes.data.authority_outbox.map((ev) => (
                      <div key={ev.id} className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-mono text-xs font-medium text-foreground">{ev.event_type}</p>
                          <StatusPill
                            label={ev.acknowledged_at ? 'ACK' : 'Pending'}
                            tone={ev.acknowledged_at ? 'success' : 'warning'}
                            dot
                          />
                        </div>
                        <p className="text-[11px] font-mono text-muted-foreground break-all">{ev.id}</p>
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">{safeFormat(ev.created_at, 'd MMM HH:mm')}</span>
                          {!ev.acknowledged_at ? (
                            <OpsActionDialog
                              action={{
                                kind: 'retry_authority_event',
                                eventId: ev.id,
                                targetLabel: `${ev.event_type} · ${ev.id.slice(0, 12)}`,
                              }}
                              mfaVerified={session.mfaVerified}
                              canWrite={canWrite}
                              compact
                            />
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm min-w-[660px]">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                          <th className="px-4 py-3 text-left font-medium">Event</th>
                          <th className="px-4 py-3 text-left font-medium">Company</th>
                          <th className="px-4 py-3 text-left font-medium">Status ACK</th>
                          <th className="px-4 py-3 text-right font-medium">Dibuat</th>
                          <th className="px-4 py-3 text-right font-medium">Aksi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opsRes.data.authority_outbox.map((ev) => (
                          <tr key={ev.id} className="border-b border-border/60 last:border-0">
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs font-medium text-foreground">{ev.event_type}</p>
                              <p className="text-[11px] font-mono text-muted-foreground">{ev.id.slice(0, 12)}…</p>
                            </td>
                            <td className="px-4 py-3 text-xs">
                              {ev.company_id ? (
                                <Link href={`/dashboard/tenants/${ev.company_id}`} className="font-mono text-primary hover:underline">
                                  {ev.company_id.slice(0, 12)}…
                                </Link>
                              ) : (
                                <span className="text-muted-foreground">-</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <StatusPill
                                label={ev.acknowledged_at ? `ACK ${safeFormat(ev.acknowledged_at, 'd MMM HH:mm')}` : 'Pending ACK'}
                                tone={ev.acknowledged_at ? 'success' : 'warning'}
                                dot
                              />
                            </td>
                            <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                              {safeFormat(ev.created_at, 'd MMM yyyy HH:mm')}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {!ev.acknowledged_at ? (
                                <OpsActionDialog
                                  action={{
                                    kind: 'retry_authority_event',
                                    eventId: ev.id,
                                    targetLabel: `${ev.event_type} · ${ev.id.slice(0, 12)}`,
                                  }}
                                  mfaVerified={session.mfaVerified}
                                  canWrite={canWrite}
                                  compact
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground">-</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Learn C4 Pilots */}
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 sm:px-5 py-4 border-b border-border">
                <h2 className="text-sm font-semibold text-foreground">
                  Pilot Webzoka Learn C4 ({opsRes.data.learn_pilots.length})
                </h2>
              </div>
              {opsRes.data.learn_pilots.length === 0 ? (
                <p className="px-5 py-8 text-sm text-muted-foreground">Belum ada pilot Learn C4 tercatat.</p>
              ) : (
                <>
                  <div className="divide-y divide-border/60 md:hidden">
                    {opsRes.data.learn_pilots.map((lp) => (
                      <div key={lp.company_id} className="p-4 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <Link href={`/dashboard/tenants/${lp.company_id}`} className="font-medium text-sm text-foreground hover:text-primary">
                            {lp.company_name ?? lp.company_id}
                          </Link>
                          <StatusPill label={lp.reserved ? 'Reserved' : 'Pending'} tone={lp.reserved ? 'success' : 'warning'} dot />
                        </div>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          Learn {lp.plan_name} · s.d. {safeFormat(lp.expires_at, 'd MMM yyyy')}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm min-w-[600px]">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                          <th className="px-4 py-3 text-left font-medium">Company</th>
                          <th className="px-4 py-3 text-left font-medium">Paket</th>
                          <th className="px-4 py-3 text-left font-medium">Reservasi</th>
                          <th className="px-4 py-3 text-right font-medium">Berakhir</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opsRes.data.learn_pilots.map((lp) => (
                          <tr key={lp.company_id} className="border-b border-border/60 last:border-0">
                            <td className="px-4 py-3">
                              <Link href={`/dashboard/tenants/${lp.company_id}`} className="font-medium text-foreground hover:text-primary">
                                {lp.company_name ?? lp.company_id}
                              </Link>
                            </td>
                            <td className="px-4 py-3 text-foreground">Learn {lp.plan_name}</td>
                            <td className="px-4 py-3">
                              <StatusPill label={lp.reserved ? 'Reserved' : 'Pending'} tone={lp.reserved ? 'success' : 'warning'} dot />
                            </td>
                            <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                              {safeFormat(lp.expires_at, 'd MMM yyyy')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    )
  }

  // Legacy DB fallback
  const db = createAdminClient()
  const [{ data: recentEvents }, healthServices] = await Promise.all([
    db
      .from('subscription_events')
      .select('id, event_type, created_at, tenant:tenants(name, platform)')
      .order('created_at', { ascending: false })
      .limit(25),
    probeEcosystemHealth(),
  ])

  const filteredEvents = (recentEvents ?? []).filter((ev: Record<string, unknown>) => {
    const tenant = ev.tenant as { platform?: string } | null
    return !tenant?.platform || isActivePlatform(tenant.platform)
  })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Ops Monitor</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Status ekosistem Webzoka, target Core DB, dan aktivitas operasional terbaru
        </p>
      </div>

      <PostureCards dbHost={dbHost} isCoreE1={isCoreE1} session={session} />
      <EcosystemHealthPanel initialServices={healthServices} />

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">Event Operasional Terbaru</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Menampilkan event terbaru untuk Business (Stock) &amp; Learn (LMS)
          </p>
        </div>
        {filteredEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center px-4">
            <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-3">
              <Activity size={22} className="text-muted-foreground/60" />
            </div>
            <p className="text-sm font-medium text-foreground">Belum ada event tercatat</p>
          </div>
        ) : (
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
        )}
      </div>
    </div>
  )
}

function PostureCards({
  dbHost,
  isCoreE1,
  session,
}: {
  dbHost: string
  isCoreE1: boolean
  session: { email: string; role: string; mfaVerified: boolean; operatorVerified: boolean }
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="bg-card border border-border rounded-xl p-5 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Target Database Aktif
          </p>
          <StatusPill
            label={isCoreE1 ? 'Core E1' : 'Transisi Pra-Switch'}
            tone={isCoreE1 ? 'success' : 'warning'}
            dot
          />
        </div>
        <p className="font-mono text-sm text-foreground break-all">{dbHost}</p>
        <p className="text-xs text-muted-foreground">
          {isCoreE1
            ? 'Terhubung ke Core E1 sebagai sumber kebenaran tunggal via RPC sa_e1_*.'
            : 'Siap dialihkan ke Core E1 (mcvekinhgcqygfddyifs) setelah migrasi aditif diterapkan.'}
        </p>
      </div>

      <div className="bg-card border border-border rounded-xl p-5 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <ShieldCheck size={13} /> Postur Sesi Operator
          </p>
          <StatusPill
            label={session.mfaVerified ? 'MFA AAL2' : 'AAL1'}
            tone={session.mfaVerified ? 'success' : 'warning'}
            dot
          />
        </div>
        <p className="text-sm font-medium text-foreground truncate">{session.email}</p>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs text-muted-foreground">
            Role: <span className="font-mono">{session.role}</span> · Operator table:{' '}
            <span className="font-mono">{session.operatorVerified ? 'terverifikasi' : 'env allowlist'}</span>
          </p>
          {!session.mfaVerified ? (
            <Link href="/mfa?next=/dashboard/ops" className="text-xs font-semibold text-primary hover:underline">
              Atur MFA →
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  )
}
