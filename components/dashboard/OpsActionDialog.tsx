'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Loader2, RefreshCw, ShieldAlert } from 'lucide-react'

export type OpsActionConfig =
  | {
      kind: 'retry_stock_activation'
      companyId?: string
      tenantId?: string
      invoiceId?: string
      label?: string
      targetLabel: string
    }
  | {
      kind: 'reconcile_duitku_invoice'
      orderRef: string
      invoiceId?: string
      label?: string
      targetLabel: string
    }
  | {
      kind: 'retry_authority_event'
      eventId: string
      label?: string
      targetLabel: string
    }

const ACTION_COPY: Record<
  OpsActionConfig['kind'],
  { title: string; buttonLabel: string; description: string; endpoint: string }
> = {
  retry_stock_activation: {
    title: 'Retry Aktivasi Business',
    buttonLabel: 'Retry Aktivasi',
    description: 'Mengirim ulang outbox aktivasi ber-HMAC dari Core E1 ke Webzoka Business melalui Customer Hub. Tidak membuat tagihan baru.',
    endpoint: '/api/admin/ops/retry-stock-activation',
  },
  reconcile_duitku_invoice: {
    title: 'Reconcile Invoice Duitku',
    buttonLabel: 'Reconcile',
    description: 'Memeriksa status pembayaran resmi Duitku lewat bridge Customer Hub. Bila lunas, status diperbarui dan aktivasi dipicu otomatis.',
    endpoint: '/api/admin/ops/reconcile-invoice',
  },
  retry_authority_event: {
    title: 'Retry Push Authority Outbox',
    buttonLabel: 'Retry Push',
    description: 'Mengirim ulang event pencabutan/perubahan peran ber-HMAC ke Webzoka Business sampai menerima ACK.',
    endpoint: '/api/admin/ops/retry-authority-event',
  },
}

export function OpsActionDialog({
  action,
  mfaVerified,
  canWrite,
  compact = false,
}: {
  action: OpsActionConfig
  mfaVerified: boolean
  canWrite: boolean
  compact?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const meta = ACTION_COPY[action.kind]

  if (!canWrite) {
    return null
  }

  const trimmedLen = reason.trim().length

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!mfaVerified || trimmedLen < 10) return

    setSubmitting(true)
    try {
      const payload =
        action.kind === 'retry_stock_activation'
          ? {
              ...(action.tenantId ? { tenantId: action.tenantId } : {}),
              ...(action.companyId ? { companyId: action.companyId } : {}),
              ...(action.invoiceId ? { invoiceId: action.invoiceId } : {}),
              reason: reason.trim(),
            }
          : action.kind === 'reconcile_duitku_invoice'
            ? {
                orderRef: action.orderRef,
                ...(action.invoiceId ? { invoiceId: action.invoiceId } : {}),
                reason: reason.trim(),
              }
            : {
                eventId: action.eventId,
                reason: reason.trim(),
              }

      const res = await fetch(meta.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        status?: string
        paid?: boolean
        pending?: boolean
        activation?: string | null
        error?: string
      }

      if (!res.ok || data.ok === false) {
        if (data.error === 'MFA_REQUIRED') {
          toast.error('Verifikasi MFA (AAL2) diperlukan untuk aksi ini.')
          return
        }
        toast.error(data.error ?? 'Aksi pemulihan gagal dijalankan.')
        return
      }

      if (action.kind === 'reconcile_duitku_invoice') {
        if (data.paid) {
          toast.success(
            `Invoice terkonfirmasi lunas.${data.activation ? ` Aktivasi: ${data.activation}.` : ''}`,
          )
        } else if (data.pending) {
          toast.info('Status Duitku masih menunggu pembayaran (pending).')
        } else {
          toast.info('Rekonsiliasi selesai tanpa perubahan status baru.')
        }
      } else {
        toast.success(`Selesai · status: ${data.status ?? 'ok'}`)
      }

      setOpen(false)
      setReason('')
      router.refresh()
    } catch {
      toast.error('Koneksi gagal saat menghubungi server.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        size={compact ? 'xs' : 'sm'}
        variant="outline"
        onClick={() => setOpen(true)}
        className={compact ? 'min-h-9 sm:min-h-7' : 'min-h-10 sm:min-h-8'}
      >
        <RefreshCw size={12} />
        <span>{action.label ?? meta.buttonLabel}</span>
      </Button>

      <Dialog open={open} onOpenChange={(next) => !submitting && setOpen(next)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{meta.title}</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {meta.description}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
              <p className="text-muted-foreground">Target</p>
              <p className="font-mono text-foreground break-all mt-0.5">{action.targetLabel}</p>
            </div>

            {!mfaVerified ? (
              <div className="rounded-lg border border-[#f3deb8] bg-[#fff6e9] dark:border-amber-800/70 dark:bg-amber-950/50 p-3 space-y-2">
                <div className="flex items-start gap-2 text-xs text-[#8a591c] dark:text-amber-200">
                  <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                  <p>
                    Sesi Anda masih <span className="font-mono font-semibold">AAL1</span>. Verifikasi MFA TOTP wajib sebelum menjalankan aksi operasional.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="w-full min-h-11 font-semibold"
                  render={<Link href="/mfa?next=/dashboard/ops" />}
                >
                  Aktifkan / Verifikasi MFA
                </Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="ops-reason" className="text-xs uppercase tracking-wider text-muted-foreground">
                    Alasan Operasional (Wajib Audit)
                  </Label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {trimmedLen}/10 min
                  </span>
                </div>
                <Textarea
                  id="ops-reason"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Contoh: Callback Duitku sempat 503, verifikasi manual tiket #104..."
                  className="text-base sm:text-sm min-h-24"
                  required
                />
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => setOpen(false)}
                className="min-h-11 sm:min-h-9"
              >
                Batal
              </Button>
              {mfaVerified ? (
                <Button
                  type="submit"
                  disabled={submitting || trimmedLen < 10}
                  className="min-h-11 sm:min-h-9 font-semibold"
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : null}
                  Jalankan
                </Button>
              ) : null}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
