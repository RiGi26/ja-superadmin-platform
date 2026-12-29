'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function SyncPortalButton({
  tenantId,
  platformLabel,
}: {
  tenantId: string
  platformLabel: string
}) {
  const [loading, setLoading] = useState(false)

  async function handleSync() {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/sync`, {
        method: 'POST',
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Gagal menyinkronkan portal.')
        return
      }
      toast.success(`Sinkronisasi ulang ke ${platformLabel} berhasil dikirim.`)
    } catch {
      toast.error('Koneksi gagal saat sinkronisasi portal.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button type="button" size="sm" variant="outline" onClick={handleSync} disabled={loading}>
      {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
      Sync Ulang Portal
    </Button>
  )
}
