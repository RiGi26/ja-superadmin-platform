'use client'

import { useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import type { PortalPresenceSnapshot } from '@/lib/portal-presence-shared'
import { formatRelativeActivity } from '@/lib/portal-presence-shared'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { Button } from '@/components/ui/button'
import { Building2, GraduationCap, Loader2, Radio, RefreshCw } from 'lucide-react'

function formatWibTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Jakarta',
  })
}

export function PortalPresencePanel({
  initialSnapshot,
  compact = false,
}: {
  initialSnapshot: PortalPresenceSnapshot
  compact?: boolean
}) {
  const [snapshot, setSnapshot] = useState<PortalPresenceSnapshot>(initialSnapshot)
  const [refreshing, setRefreshing] = useState(false)

  async function handleRefresh() {
    setRefreshing(true)
    try {
      const res = await fetch(`/api/admin/ops/presence?window=${snapshot.windowMinutes}`, {
        cache: 'no-store',
      })
      const data = (await res.json().catch(() => null)) as (PortalPresenceSnapshot & { ok?: boolean }) | null
      if (!res.ok || !data?.ok) {
        toast.error('Gagal menyegarkan aktivitas portal.')
        return
      }
      setSnapshot(data)
      toast.success('Aktivitas portal diperbarui.')
    } catch {
      toast.error('Koneksi gagal saat menyegarkan aktivitas portal.')
    } finally {
      setRefreshing(false)
    }
  }

  const nowMs = Date.parse(snapshot.checkedAt)
  const { business, learn } = snapshot.portals
  const itemsToShow = compact ? snapshot.items.slice(0, 6) : snapshot.items

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
      <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Radio size={14} className="text-primary" />
              Aktivitas Portal (Near Real-Time ≤ {snapshot.windowMinutes} mnt)
            </h2>
            <StatusPill
              label={`${snapshot.summary.totalOnlineCompanies} online`}
              tone={snapshot.summary.totalOnlineCompanies > 0 ? 'success' : 'neutral'}
              dot={snapshot.summary.totalOnlineCompanies > 0}
              className="text-[11px]"
            />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            Diperbarui {formatWibTime(snapshot.checkedAt)} WIB · Non-PII (tanpa data transaksi pelanggan)
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {compact ? (
            <Link
              href="/dashboard/ops#portal-presence"
              className="inline-flex items-center justify-center rounded-lg border border-border bg-card px-3 min-h-11 sm:min-h-8 text-xs font-medium text-foreground hover:bg-muted transition-colors flex-1 sm:flex-none"
            >
              Detail Ops
            </Link>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={refreshing}
            className="min-h-11 sm:min-h-8 flex-1 sm:flex-none shrink-0"
          >
            {refreshing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            Refresh
          </Button>
        </div>
      </div>

      {/* Portal summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border/60 border-b border-border/60 bg-muted/20">
        <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Building2 size={13} className="text-primary" /> Webzoka Business
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
              {business.ok
                ? `${snapshot.summary.businessOnlineCompanies} company · ${snapshot.summary.businessOnlineUsers} user aktif · ${business.latencyMs} ms`
                : business.error ?? 'Belum tersedia'}
            </p>
          </div>
          <StatusPill
            label={business.ok ? 'Terhubung' : business.code === 'not_deployed' || business.code === 'rpc_missing' ? 'Belum Aktif' : 'Gagal'}
            tone={business.ok ? 'success' : 'warning'}
            dot
            className="text-[10px] shrink-0"
          />
        </div>

        <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <GraduationCap size={13} className="text-[#275b45] dark:text-emerald-400" /> Webzoka Learn
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
              {learn.ok
                ? `${snapshot.summary.learnOnlineTenants} tenant · ${snapshot.summary.learnOnlineUsers} sesi/user aktif · ${learn.latencyMs} ms`
                : learn.error ?? 'Belum tersedia'}
            </p>
          </div>
          <StatusPill
            label={learn.ok ? 'Terhubung' : learn.code === 'not_deployed' || learn.code === 'rpc_missing' ? 'Belum Aktif' : 'Gagal'}
            tone={learn.ok ? 'success' : 'warning'}
            dot
            className="text-[10px] shrink-0"
          />
        </div>
      </div>

      {/* Items */}
      {itemsToShow.length === 0 ? (
        <div className="px-4 sm:px-5 py-8 text-center">
          <p className="text-sm font-medium text-foreground">
            {business.ok || learn.ok
              ? 'Belum ada aktivitas portal tercatat'
              : 'Endpoint presence belum aktif di Business / Learn'}
          </p>
          <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
            {business.ok || learn.ok
              ? `Ketika pengguna membuka Business atau Learn, status aktif (≤ ${snapshot.windowMinutes} menit) akan muncul di sini saat di-refresh.`
              : 'Setelah migrasi SQL dan endpoint /api/internal/presence dirilis di Business & Learn, klik Refresh untuk melihat aktivitas.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile stacked cards (390px) */}
          <div className="divide-y divide-border/60 md:hidden">
            {itemsToShow.map((item) => {
              const key = item.companyId ?? `lms:${item.learn?.tenantId ?? 'unknown'}`
              return (
                <div key={key} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {item.companyId ? (
                        <Link
                          href={`/dashboard/tenants/${item.companyId}`}
                          className="font-medium text-sm text-foreground hover:text-primary break-words"
                        >
                          {item.companyName ?? item.companyId}
                        </Link>
                      ) : (
                        <p className="font-medium text-sm text-foreground break-words">
                          {item.companyName ?? `Learn ${item.learn?.tenantId.slice(0, 8)}`}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                        Terakhir aktif: {formatRelativeActivity(item.lastSeenAt, nowMs)}
                      </p>
                    </div>
                    <StatusPill
                      label={item.onlineAny ? 'Online' : 'Idle'}
                      tone={item.onlineAny ? 'success' : 'neutral'}
                      dot
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {item.business ? (
                      <StatusPill
                        label={
                          item.business.onlineNow
                            ? `Business · ${item.business.activeUsers} aktif`
                            : `Business · ${formatRelativeActivity(item.business.lastSeenAt, nowMs)}`
                        }
                        tone={item.business.onlineNow ? 'info' : 'neutral'}
                        className="text-[10px]"
                      />
                    ) : null}
                    {item.learn ? (
                      <StatusPill
                        label={
                          item.learn.onlineNow
                            ? `Learn · ${Math.max(item.learn.activeUsers, item.learn.activeLinks > 0 ? 1 : 0)} aktif`
                            : `Learn · ${formatRelativeActivity(item.learn.lastSeenAt, nowMs)}`
                        }
                        tone={item.learn.onlineNow ? 'success' : 'neutral'}
                        className="text-[10px]"
                      />
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm min-w-[660px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-3 text-left font-medium">Company / Tenant</th>
                  <th className="px-4 py-3 text-left font-medium">Webzoka Business</th>
                  <th className="px-4 py-3 text-left font-medium">Webzoka Learn</th>
                  <th className="px-4 py-3 text-right font-medium">Terakhir Aktif</th>
                </tr>
              </thead>
              <tbody>
                {itemsToShow.map((item) => {
                  const key = item.companyId ?? `lms:${item.learn?.tenantId ?? 'unknown'}`
                  return (
                    <tr key={key} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`size-2 rounded-full shrink-0 ${
                              item.onlineAny ? 'bg-[#2e7d5b] dark:bg-emerald-400' : 'bg-muted-foreground/30'
                            }`}
                            aria-hidden="true"
                          />
                          {item.companyId ? (
                            <Link
                              href={`/dashboard/tenants/${item.companyId}`}
                              className="font-medium text-foreground hover:text-primary"
                            >
                              {item.companyName ?? item.companyId.slice(0, 12)}
                            </Link>
                          ) : (
                            <span className="font-medium text-foreground">
                              {item.companyName ?? `Learn ${item.learn?.tenantId.slice(0, 8)}`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {item.business ? (
                          <div className="flex items-center gap-2">
                            <StatusPill
                              label={
                                item.business.onlineNow
                                  ? `Online (${item.business.activeUsers} user)`
                                  : 'Idle'
                              }
                              tone={item.business.onlineNow ? 'info' : 'neutral'}
                              dot
                              className="text-[11px]"
                            />
                            <span className="text-muted-foreground tabular-nums">
                              {formatRelativeActivity(item.business.lastSeenAt, nowMs)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {item.learn ? (
                          <div className="flex items-center gap-2">
                            <StatusPill
                              label={
                                item.learn.onlineNow
                                  ? `Online (${Math.max(item.learn.activeUsers, item.learn.activeLinks > 0 ? 1 : 0)} aktif)`
                                  : 'Idle'
                              }
                              tone={item.learn.onlineNow ? 'success' : 'neutral'}
                              dot
                              className="text-[11px]"
                            />
                            <span className="text-muted-foreground tabular-nums">
                              {formatRelativeActivity(item.learn.lastSeenAt, nowMs)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                        {formatRelativeActivity(item.lastSeenAt, nowMs)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
