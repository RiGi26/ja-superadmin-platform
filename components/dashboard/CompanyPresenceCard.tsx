'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import type { PortalPresenceStatus, UnifiedCompanyPresence } from '@/lib/portal-presence-shared'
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

export function CompanyPresenceCard({
  companyId,
  initialPresence,
  initialCheckedAt,
  initialPortals,
  windowMinutes = 5,
}: {
  companyId: string
  initialPresence: UnifiedCompanyPresence | null
  initialCheckedAt: string
  initialPortals: { business: PortalPresenceStatus; learn: PortalPresenceStatus }
  windowMinutes?: number
}) {
  const [presence, setPresence] = useState<UnifiedCompanyPresence | null>(initialPresence)
  const [checkedAt, setCheckedAt] = useState(initialCheckedAt)
  const [portals, setPortals] = useState(initialPortals)
  const [refreshing, setRefreshing] = useState(false)

  async function handleRefresh() {
    setRefreshing(true)
    try {
      const res = await fetch(
        `/api/admin/ops/presence?companyId=${encodeURIComponent(companyId)}&window=${windowMinutes}`,
        { cache: 'no-store' },
      )
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean
        checkedAt?: string
        portals?: { business: PortalPresenceStatus; learn: PortalPresenceStatus }
        item?: UnifiedCompanyPresence | null
      } | null
      if (!res.ok || !data?.ok) {
        toast.error('Gagal memperbarui status aktif company.')
        return
      }
      setPresence(data.item ?? null)
      if (data.checkedAt) setCheckedAt(data.checkedAt)
      if (data.portals) setPortals(data.portals)
      toast.success('Status aktif diperbarui.')
    } catch {
      toast.error('Koneksi gagal saat memeriksa status aktif.')
    } finally {
      setRefreshing(false)
    }
  }

  const nowMs = Date.parse(checkedAt)

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium text-foreground flex items-center gap-1.5">
              <Radio size={14} className="text-primary" /> Aktivitas Portal (≤ {windowMinutes} mnt)
            </p>
            <StatusPill
              label={presence?.onlineAny ? 'Sedang Aktif' : 'Tidak Terdeteksi Online'}
              tone={presence?.onlineAny ? 'success' : 'neutral'}
              dot
              className="text-[11px]"
            />
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
            Diperbarui {formatWibTime(checkedAt)} WIB · Near real-time (lease/sesi portal)
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={refreshing}
          className="min-h-11 sm:min-h-8 w-full sm:w-auto shrink-0"
        >
          {refreshing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Building2 size={13} className="text-primary" /> Business
            </p>
            <StatusPill
              label={
                !portals.business.ok
                  ? 'Belum Aktif'
                  : presence?.business?.onlineNow
                    ? `Online (${presence.business.activeUsers})`
                    : 'Idle'
              }
              tone={
                !portals.business.ok
                  ? 'warning'
                  : presence?.business?.onlineNow
                    ? 'info'
                    : 'neutral'
              }
              dot
              className="text-[10px]"
            />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {!portals.business.ok
              ? portals.business.error ?? 'Endpoint belum tersedia'
              : presence?.business
                ? `Terakhir aktif: ${formatRelativeActivity(presence.business.lastSeenAt, nowMs)} · ${presence.business.activeLeases} lease aktif`
                : 'Belum ada sesi/lease tercatat'}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <GraduationCap size={13} className="text-[#275b45] dark:text-emerald-400" /> Learn
            </p>
            <StatusPill
              label={
                !portals.learn.ok
                  ? 'Belum Aktif'
                  : presence?.learn?.onlineNow
                    ? `Online (${Math.max(presence.learn.activeUsers, presence.learn.activeLinks > 0 ? 1 : 0)})`
                    : 'Idle'
              }
              tone={
                !portals.learn.ok
                  ? 'warning'
                  : presence?.learn?.onlineNow
                    ? 'success'
                    : 'neutral'
              }
              dot
              className="text-[10px]"
            />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {!portals.learn.ok
              ? portals.learn.error ?? 'Endpoint belum tersedia'
              : presence?.learn
                ? `Terakhir aktif: ${formatRelativeActivity(presence.learn.lastSeenAt, nowMs)} · ${presence.learn.activeLinks} link · ${presence.learn.recentEvents} event`
                : 'Belum ada sesi/aktivitas tercatat'}
          </p>
        </div>
      </div>
    </div>
  )
}
