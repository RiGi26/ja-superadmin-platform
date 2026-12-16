'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { checkStockActivationAction } from '../checkout/stock/actions'

/** One mounted pending view gets five minutes, including slow or failed checks.
 * No overlapping requests and no timer reset after a response or tab switch. */
export function pollStockActivation(check: () => Promise<string>, active: () => void, ended?: (state: 'timeout' | 'unavailable') => void) {
  const deadline = Date.now() + 5 * 60_000
  let stopped = false
  let delay = 5_000
  let timer: ReturnType<typeof setTimeout>
  function schedule() {
    if (stopped) return
    const remaining = deadline - Date.now()
    if (remaining <= delay) {
      timer = setTimeout(() => { if (!stopped) ended?.('timeout') }, Math.max(0, remaining))
      return
    }
    timer = setTimeout(async () => {
      if (stopped) return
      if (Date.now() >= deadline) { ended?.('timeout'); return }
      try {
        const result = await check()
        if (stopped) return
        if (Date.now() >= deadline) { ended?.('timeout'); return }
        if (result === 'active') { stopped = true; active(); return }
        if (result === 'unavailable') { stopped = true; ended?.('unavailable'); return }
      } catch { /* Manual status checking remains available after network errors. */ }
      delay = Math.min(delay * 2, 30_000)
      schedule()
    }, delay)
  }
  schedule()
  return () => { stopped = true; clearTimeout(timer) }
}

export function StockActivationStatus({ invoiceId, className }: { invoiceId: string; className: string }) {
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('Kami memeriksa aktivasi secara otomatis hingga lima menit.')
  const requests = useRef(new Map<string, ReturnType<typeof checkStockActivationAction>>())
  const reloadRequested = useRef(false)
  const checkStatus = useCallback(() => {
    const pending = requests.current.get(invoiceId)
    if (pending) return pending
    const request = checkStockActivationAction(invoiceId).finally(() => { requests.current.delete(invoiceId) })
    requests.current.set(invoiceId, request)
    return request
  }, [invoiceId])
  const reload = useCallback(() => {
    if (reloadRequested.current) return
    reloadRequested.current = true
    window.location.reload()
  }, [])
  useEffect(() => pollStockActivation(checkStatus, reload, state => {
    setMessage(state === 'timeout'
      ? 'Pemeriksaan otomatis selesai. Aktivasi belum terkonfirmasi.'
      : 'Status aktivasi belum dapat dimuat. Coba lagi atau hubungi bantuan.')
  }), [checkStatus, reload])
  async function check() {
    if (checking) return
    setChecking(true)
    try {
      const result = await checkStatus()
      if (result === 'active') reload()
      else setMessage(result === 'pending' ? 'Stock masih dalam proses aktivasi.' : 'Status belum dapat diperiksa. Masuk kembali atau coba lagi nanti.')
    } catch { setMessage('Koneksi terputus. Coba periksa status kembali.') }
    finally { setChecking(false) }
  }
  return <div><p role="status">{message}</p><button type="button" className={className} onClick={check} disabled={checking}>{checking ? 'Memeriksa status…' : 'Periksa aktivasi'}</button> <a href="/hub/account?view=support">Hubungi bantuan</a></div>
}
