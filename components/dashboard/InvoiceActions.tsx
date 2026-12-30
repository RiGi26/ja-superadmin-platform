'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function InvoiceActions({
  status,
  paymentUrl,
  compact = false,
}: {
  invoiceId?: string
  status: string
  paymentUrl?: string | null
  compact?: boolean
}) {
  const [copied, setCopied] = useState(false)

  const canCopyLink =
    (status === 'awaiting_payment' || status === 'unpaid') && Boolean(paymentUrl)

  if (!canCopyLink) {
    return null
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
      <Button
        type="button"
        size={compact ? 'xs' : 'sm'}
        variant="outline"
        onClick={handleCopyLink}
        title="Salin link pembayaran"
        aria-label="Salin link pembayaran"
      >
        {copied ? (
          <Check size={12} className="text-[#275b45] dark:text-emerald-400" />
        ) : (
          <Copy size={12} />
        )}
        {compact ? null : 'Salin Link'}
      </Button>
    </div>
  )
}
