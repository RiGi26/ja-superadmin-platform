'use client'

import { useEffect, useRef } from 'react'

export function AutoStockLaunch({
  action,
  companyId,
  reservationId,
  commandId,
  companyName,
  buttonClassName,
}: {
  action: string
  companyId: string
  reservationId: string
  commandId: string
  companyName: string
  buttonClassName: string
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    // Strip launch=stock before submitting so browser Back from Stock does not loop.
    const url = new URL(window.location.href)
    if (url.searchParams.has('launch')) {
      url.searchParams.delete('launch')
      const clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '')
      window.history.replaceState(null, '', clean)
    }
    formRef.current?.submit()
  }, [])

  return (
    <form ref={formRef} method="post" action={action}>
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="reservationId" value={reservationId} />
      <input type="hidden" name="commandId" value={commandId} />
      <button className={buttonClassName}>
        Menghubungkan ke {companyName}…
      </button>
    </form>
  )
}
