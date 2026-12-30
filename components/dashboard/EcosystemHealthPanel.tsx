'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import type { EcosystemProbeResult } from '@/lib/ecosystem-health'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { Button } from '@/components/ui/button'
import { ExternalLink, Loader2, RefreshCw } from 'lucide-react'

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Jakarta',
  })
}

export function EcosystemHealthPanel({
  initialServices,
}: {
  initialServices: EcosystemProbeResult[]
}) {
  const [services, setServices] = useState<EcosystemProbeResult[]>(initialServices)
  const [refreshing, setRefreshing] = useState(false)

  async function handleRefresh() {
    setRefreshing(true)
    try {
      const res = await fetch('/api/admin/ops/health', { cache: 'no-store' })
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean
        services?: EcosystemProbeResult[]
      } | null
      if (!res.ok || !data?.ok || !Array.isArray(data.services)) {
        toast.error('Gagal memperbarui probe kesehatan ekosistem.')
        return
      }
      setServices(data.services)
      toast.success('Probe kesehatan diperbarui.')
    } catch {
      toast.error('Koneksi gagal saat menjalankan probe.')
    } finally {
      setRefreshing(false)
    }
  }

  const healthyCount = services.filter((s) => s.ok).length

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
      <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-foreground">
              Layanan Ekosistem Webzoka (Live Probe)
            </h2>
            <StatusPill
              label={`${healthyCount}/${services.length} Sehat`}
              tone={healthyCount === services.length ? 'success' : healthyCount > 0 ? 'warning' : 'danger'}
              dot
              className="text-[11px]"
            />
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Cek server-side langsung (timeout 4 dtk, allowlist tetap). Checkout &amp; Duitku terpusat di Customer Hub.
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
          Cek Ulang
        </Button>
      </div>

      <div className="divide-y divide-border/60">
        {services.map((svc) => (
          <div
            key={svc.id}
            className="px-4 sm:px-5 py-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-medium text-foreground">{svc.name}</p>
                <StatusPill
                  label={svc.ok ? `HTTP ${svc.status}` : svc.error ?? 'Gagal'}
                  tone={svc.ok ? 'success' : 'danger'}
                  dot
                  className="text-[10px] px-1.5 py-0"
                />
                {svc.dataSource ? (
                  <StatusPill label={svc.dataSource} tone="info" className="text-[10px] px-1.5 py-0 font-mono" />
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {svc.role} · <span className="font-mono tabular-nums">{svc.latencyMs} ms</span> ·{' '}
                <span className="tabular-nums">{formatTime(svc.checkedAt)} WIB</span>
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs shrink-0">
              <a
                href={svc.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 min-h-9 sm:min-h-7 font-mono text-primary hover:bg-muted transition-colors"
              >
                {svc.url.replace('https://', '')} <ExternalLink size={11} />
              </a>
              <a
                href={svc.healthUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 min-h-9 sm:min-h-7 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                JSON
              </a>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
