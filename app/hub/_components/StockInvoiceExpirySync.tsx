'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { checkExpiredStockInvoiceAction } from '../checkout/stock/actions'

/**
 * Checks an open invoice that has passed the 30-minute checkout window once on
 * mount via the authoritative server recovery flow. Reloads automatically when
 * the provider confirms paid, failed, or expired so the customer immediately
 * sees the updated status and retry CTA.
 */
export function StockInvoiceExpirySync({ invoiceId, className }: { invoiceId: string; className: string }) {
  const started = useRef(false)
  const reloading = useRef(false)
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('Batas bayar 30 menit telah lewat. Kami memeriksa status terbaru dari penyedia pembayaran.')

  const runCheck = useCallback(async () => {
    setChecking(true)
    try {
      const status = await checkExpiredStockInvoiceAction(invoiceId)
      if (status === 'paid' || status === 'failed' || status === 'expired') {
        if (!reloading.current) {
          reloading.current = true
          setMessage('Status tagihan diperbarui. Memuat ulang halaman.')
          window.location.reload()
        }
        return
      }
      if (status === 'unavailable') {
        setMessage('Status tagihan belum dapat diperiksa otomatis. Tekan tombol di samping untuk mencoba lagi.')
      } else {
        setMessage('Penyedia pembayaran belum menutup tagihan ini. Anda dapat memeriksa ulang beberapa saat lagi.')
      }
    } catch {
      setMessage('Koneksi terputus saat memeriksa tagihan. Tekan tombol di samping untuk mencoba lagi.')
    } finally {
      setChecking(false)
    }
  }, [invoiceId])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void runCheck()
  }, [runCheck])

  return (
    <div role="status" aria-live="polite">
      <p>{message}</p>
      <button type="button" className={className} onClick={() => void runCheck()} disabled={checking}>
        {checking ? 'Memeriksa status…' : 'Periksa ulang status'}
      </button>
    </div>
  )
}

/**
 * Keeps the 30-minute deadline live when a customer leaves the billing tab open,
 * transitioning cleanly to StockInvoiceExpirySync once expiresAtMs is reached.
 */
export function StockInvoiceDeadline({
  invoiceId,
  expiresAtMs,
  deadlineLabel,
  deadlineClassName,
  syncWrapperClassName,
  buttonClassName,
}: {
  invoiceId: string
  expiresAtMs: number
  deadlineLabel: string
  deadlineClassName: string
  syncWrapperClassName: string
  buttonClassName: string
}) {
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    const remaining = expiresAtMs - Date.now()
    if (remaining <= 0) {
      setExpired(true)
      return
    }
    const timer = window.setTimeout(() => setExpired(true), Math.min(remaining + 250, 2_147_483_647))
    return () => window.clearTimeout(timer)
  }, [expiresAtMs])

  if (!expired) {
    return <span className={deadlineClassName}>Batas bayar: {deadlineLabel}</span>
  }
  return (
    <div className={syncWrapperClassName}>
      <StockInvoiceExpirySync invoiceId={invoiceId} className={buttonClassName} />
    </div>
  )
}
