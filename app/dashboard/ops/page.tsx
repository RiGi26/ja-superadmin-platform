import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { Activity, ExternalLink, ShieldCheck } from 'lucide-react'
import { StatusPill } from '@/components/dashboard/StatusPill'
import {
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'

export const dynamic = 'force-dynamic'

const ECOSYSTEM_ENDPOINTS = [
  { name: 'Customer Hub', url: 'https://hub.webzoka.com', health: 'https://hub.webzoka.com/api/health', role: 'Billing, Duitku, SSO Owner' },
  { name: 'Webzoka Business', url: 'https://business.webzoka.com', health: 'https://business.webzoka.com/api/health', role: 'Operasional Bisnis & Stok' },
  { name: 'Webzoka Learn', url: 'https://lms.webzoka.com', health: 'https://lms.webzoka.com/api/health', role: 'LMS & Kelas' },
  { name: 'Landing Webzoka', url: 'https://webzoka.com', health: 'https://webzoka.com', role: 'Katalog & Informasi Produk' },
]

function getSupabaseHost(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!raw) return 'belum diset'
  try {
    return new URL(raw).host
  } catch {
    return 'URL tidak valid'
  }
}

export default async function OpsMonitorPage() {
  const session = await requireSuperadminPage()
  const db = createAdminClient()

  const { data: recentEvents } = await db
    .from('subscription_events')
    .select('id, event_type, created_at, tenant:tenants(name, platform)')
    .order('created_at', { ascending: false })
    .limit(25)

  const filteredEvents = (recentEvents ?? []).filter((ev: Record<string, unknown>) => {
    const tenant = ev.tenant as { platform?: string } | null
    return !tenant?.platform || isActivePlatform(tenant.platform)
  })

  const dbHost = getSupabaseHost()
  const isCoreE1 = dbHost === 'mcvekinhgcqygfddyifs.supabase.co'

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Ops Monitor</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Status ekosistem Webzoka, target Core DB, dan aktivitas operasional terbaru
        </p>
      </div>

      {/* Control Plane Posture */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-xl p-5 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Target Database Aktif
            </p>
            <StatusPill
              label={isCoreE1 ? 'Core E1' : 'Transisi Fase 1'}
              tone={isCoreE1 ? 'success' : 'warning'}
              dot
            />
          </div>
          <p className="font-mono text-sm text-foreground break-all">{dbHost}</p>
          <p className="text-xs text-muted-foreground">
            {isCoreE1
              ? 'Terhubung ke Core E1 sebagai sumber kebenaran tunggal.'
              : 'Menunggu Fase 2: migrasi aditif superadmin_ops_private dan alih env ke Core E1 (mcvekinhgcqygfddyifs).'}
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
          <p className="text-xs text-muted-foreground">
            Role: <span className="font-mono">{session.role}</span> · Operator table:{' '}
            <span className="font-mono">{session.operatorVerified ? 'terverifikasi' : 'env allowlist'}</span>
          </p>
        </div>
      </div>

      {/* Ecosystem Surface Directory */}
      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">Layanan Ekosistem Webzoka</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Checkout dan callback Duitku pelanggan berjalan terpusat di Customer Hub (hub.webzoka.com)
          </p>
        </div>
        <div className="divide-y divide-border/60">
          {ECOSYSTEM_ENDPOINTS.map((item) => (
            <div
              key={item.name}
              className="px-5 py-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{item.name}</p>
                <p className="text-xs text-muted-foreground">{item.role}</p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
                >
                  {item.url.replace('https://', '')} <ExternalLink size={11} />
                </a>
                <a
                  href={item.health}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  Health
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Events */}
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
            <p className="text-xs text-muted-foreground mt-1 max-w-sm">
              Antrean outbox aktivasi Business dan reservasi pilot Learn akan tampil di sini setelah Fase 2 terhubung ke Core E1.
            </p>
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
                        {format(new Date(ev.created_at as string), 'd MMM yyyy HH:mm', {
                          locale: localeId,
                        })}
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
