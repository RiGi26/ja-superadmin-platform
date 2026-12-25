'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import styles from './hub-interior.module.css'

const FALLBACK_DELAY_MS = 3000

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
  const logoRef = useRef<HTMLImageElement>(null)
  const started = useRef(false)
  const [showFallback, setShowFallback] = useState(false)

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && fullScreen) {
        window.location.reload()
      }
    }
    window.addEventListener('pageshow', onPageShow)

    let submitTimer: number | undefined
    let fallbackTimer: number | undefined
    if (fullScreen) {
      fallbackTimer = window.setTimeout(() => setShowFallback(true), FALLBACK_DELAY_MS)
    }

    if (!started.current) {
      started.current = true
      // Strip launch=stock before submitting so browser Back from Stock does not loop.
      const url = new URL(window.location.href)
      if (url.searchParams.has('launch')) {
        url.searchParams.delete('launch')
        const clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '')
        window.history.replaceState(null, '', clean)
      }
      const submitNow = () => formRef.current?.submit()
      // Give the 8 KB brand mark a tiny moment to decode on slow mobile links so iOS does not flash a broken icon.
      if (fullScreen && logoRef.current && !logoRef.current.complete) {
        submitTimer = window.setTimeout(submitNow, 180)
      } else {
        submitNow()
      }
    }

    return () => {
      if (submitTimer !== undefined) window.clearTimeout(submitTimer)
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [fullScreen])

  if (fullScreen) {
    return (
      <main className={styles.launchScreen} lang="id">
        <section className={styles.launchCard} aria-labelledby="stock-launch-title">
          <div className={styles.launchBrand}>
            <Image
              ref={logoRef}
              src="/webzoka-mark.png"
              alt=""
              width={36}
              height={36}
              decoding="sync"
              priority
              unoptimized
            />
            <span className={styles.launchWordmark} translate="no">webzoka</span>
          </div>
          <div className={styles.launchSpinner} aria-hidden="true" />
          <h1 id="stock-launch-title" className={styles.launchTitle}>
            Membuka workspace…
          </h1>
          <p className={styles.launchSubtitle} role="status" aria-live="polite">
            {companyName}
          </p>
          <form ref={formRef} method="post" action={action} className={styles.launchForm}>
            <input type="hidden" name="companyId" value={companyId} />
            <input type="hidden" name="reservationId" value={reservationId} />
            <input type="hidden" name="commandId" value={commandId} />
            {showFallback && (
              <div className={styles.launchFallback}>
                <button type="submit" className={buttonClassName}>
                  Lanjutkan
                </button>
              </div>
            )}
            <noscript>
              <div className={styles.launchFallback}>
                <button type="submit" className={buttonClassName}>
                  Lanjutkan
                </button>
              </div>
            </noscript>
          </form>
          {showFallback && hubHref ? (
            <a className={styles.launchHubLink} href={hubHref}>
              Ke Hub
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
        Membuka workspace…
      </button>
    </form>
  )
}
