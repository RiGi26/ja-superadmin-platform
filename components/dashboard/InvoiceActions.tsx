'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function InvoiceActions({
  invoiceId,
  status,
  paymentUrl,
  compact = false,
}: {
  invoiceId: string
  status: string
  paymentUrl?: string | null
  compact?: boolean
}) {
  const router = useRouter()
  const [checking, setChecking] = useState(false)
  const [copied, setCopied] = useState(false)

  const canCheckStatus = status === 'awaiting_payment' || status === 'unpaid'
  const canCopyLink = canCheckStatus && Boolean(paymentUrl)

  if (!canCheckStatus && !canCopyLink) {
    return null
  }

  async function handleCheckStatus() {
    setChecking(true)
    try {
      const res = await fetch('/api/billing/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice_id: invoiceId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        confirmed?: boolean
        status?: string
        error?: string
      }

      if (!res.ok) {
        toast.error(data.error ?? 'Gagal memeriksa status ke Duitku.')
        return
      }

      if (data.status === 'paid') {
        toast.success('Pembayaran terkonfirmasi Lunas.')
      } else if (data.status === 'awaiting_payment') {
        toast.info('Status masih menunggu pembayaran.')
      } else if (data.status === 'expired' || data.status === 'failed') {
        toast.warning(`Status invoice: ${data.status}.`)
      } else {
        toast.info(`Status terbaru: ${data.status ?? 'tidak diketahui'}.`)
      }

      router.refresh()
    } catch {
      toast.error('Koneksi gagal saat mengecek status.')
    } finally {
      setChecking(false)
    }
  }

  async function handleCopyLink() {
    if (!paymentUrl) return
    try {
      await navigator.clipboard.writeText(paymentUrl)
      setCopied(true)
      toast.success('Link pembayaran disalin.')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Gagal menyalin link pembayaran.')
    }
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      {canCopyLink ? (
        <Button
          type="button"
          size={compact ? 'xs' : 'sm'}
          variant="outline"
          onClick={handleCopyLink}
          title="Salin link pembayaran Duitku"
          aria-label="Salin link pembayaran"
        >
          {copied ? <Check size={12} className="text-[#275b45] dark:text-emerald-400" /> : <Copy size={12} />}
          {compact ? null : 'Salin Link'}
        </Button>
      ) : null}
      {canCheckStatus ? (
        <Button
          type="button"
          size={compact ? 'xs' : 'sm'}
          variant="secondary"
          onClick={handleCheckStatus}
          disabled={checking}
          title="Cek status terbaru di Duitku"
        >
          {checking ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          {compact ? 'Cek' : 'Cek Status'}
        </Button>
      ) : null}
    </div>
  )
}
