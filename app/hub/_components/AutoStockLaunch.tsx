'use client'

import { useEffect, useRef } from 'react'
import Image from 'next/image'
import styles from './hub-interior.module.css'

export function AutoStockLaunch({
  action,
  companyId,
  reservationId,
  commandId,
  companyName,
  buttonClassName,
  fullScreen = false,
  hubHref,
}: {
  action: string
  companyId: string
  reservationId: string
  commandId: string
  companyName: string
  buttonClassName: string
  fullScreen?: boolean
  hubHref?: string
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const started = useRef(false)

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && fullScreen) {
        window.location.reload()
      }
    }
    window.addEventListener('pageshow', onPageShow)

    if (!started.current) {
      started.current = true
      // Strip launch=stock before submitting so browser Back from Stock does not loop.
      const url = new URL(window.location.href)
      if (url.searchParams.has('launch')) {
        url.searchParams.delete('launch')
        const clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '')
        window.history.replaceState(null, '', clean)
      }
      formRef.current?.submit()
    }

    return () => window.removeEventListener('pageshow', onPageShow)
  }, [fullScreen])

  if (fullScreen) {
    return (
      <main className={styles.launchScreen} lang="id">
        <section className={styles.launchCard} aria-labelledby="stock-launch-title">
          <div className={styles.launchBrand}>
            <Image src="/logo-rocket.png" alt="" width={36} height={36} priority unoptimized />
            <span className={styles.launchWordmark} translate="no">webzoka</span>
          </div>
          <div className={styles.launchSpinner} aria-hidden="true" />
          <h1 id="stock-launch-title" className={styles.launchTitle}>
            Membuka Webzoka Business
          </h1>
          <p className={styles.launchSubtitle} role="status" aria-live="polite">
            Menghubungkan ke {companyName}…
          </p>
          <form ref={formRef} method="post" action={action} className={styles.launchForm}>
            <input type="hidden" name="companyId" value={companyId} />
            <input type="hidden" name="reservationId" value={reservationId} />
            <input type="hidden" name="commandId" value={commandId} />
            <button type="submit" className={buttonClassName}>
              Lanjutkan ke Webzoka Business
            </button>
          </form>
          {hubHref ? (
            <a className={styles.launchHubLink} href={hubHref}>
              Buka Customer Hub
            </a>
          ) : null}
        </section>
      </main>
    )
  }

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
