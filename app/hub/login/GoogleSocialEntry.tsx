'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import styles from './login.module.css'

const FALLBACK_DELAY_MS = 3000

export function GoogleSocialEntry({
  enabled,
  next,
  signup = false,
  compact = false,
  emailHref,
}: {
  enabled: boolean
  next?: string | null
  signup?: boolean
  compact?: boolean
  emailHref?: string
}) {
  const [pending, setPending] = useState(false)
  const [showFallback, setShowFallback] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const autoStarted = useRef(false)

  useEffect(() => {
    const restore = () => setPending(false)
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])

  useEffect(() => {
    if (!enabled || signup || autoStarted.current) return
    const url = new URL(window.location.href)
    if (url.searchParams.get('provider') !== 'google' || url.searchParams.has('message')) return
    autoStarted.current = true
    // Strip provider=google before submitting so browser Back from Google does not loop.
    url.searchParams.delete('provider')
    const clean = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '')
    window.history.replaceState(null, '', clean)
    const fallbackTimer = compact ? window.setTimeout(() => setShowFallback(true), FALLBACK_DELAY_MS) : undefined
    formRef.current?.requestSubmit()
    return () => {
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer)
    }
  }, [enabled, signup, compact])

  if (!enabled) return null

  const noticeId = signup ? 'google-signup-notice' : undefined
  const label = signup ? 'Daftar dengan Google' : 'Masuk dengan Google'
  function submit(event: FormEvent<HTMLFormElement>) {
    if (pending) event.preventDefault()
    else setPending(true)
  }

  if (compact) {
    return (
      <form ref={formRef} method="post" action="/api/auth/social/google/start" className={styles.devForm}
        onSubmit={submit} aria-label={label} aria-busy={pending}>
        <input type="hidden" name="next" value={next ?? '/hub/account'} />
        {showFallback && (
          <div className={styles.handoffFallback}>
            <button type="submit" className={styles.secondaryButton}>
              Lanjutkan
            </button>
            {emailHref && (
              <a className={styles.handoffEmailLink} href={emailHref}>
                Masuk dengan email
              </a>
            )}
          </div>
        )}
        <noscript>
          <div className={styles.handoffFallback}>
            <button type="submit" className={styles.secondaryButton}>
              Lanjutkan
            </button>
            {emailHref && (
              <a className={styles.handoffEmailLink} href={emailHref}>
                Masuk dengan email
              </a>
            )}
          </div>
        </noscript>
      </form>
    )
  }

  return (
    <>
      <form ref={formRef} method="post" action="/api/auth/social/google/start" className={styles.devForm}
        onSubmit={submit} aria-label={label} aria-describedby={noticeId} aria-busy={pending}>
        <input type="hidden" name="next" value={next ?? '/hub/account'} />
        <button type="submit" className={styles.secondaryButton} disabled={pending}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.72-2.46 1.15-4.22 1.15-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.05 21.16 7.21 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.03 14.01c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.15H1.03A11.96 11.96 0 0 0 0 11.65c0 1.93.46 3.76 1.03 5.5l4-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.84 1.03 6.85l4 3.14c.98-2.94 3.73-5.24 6.97-5.24Z"
            />
          </svg>
          {pending ? 'Menghubungkan ke Google…' : label}
        </button>
        {signup && (
          <p id={noticeId} className={styles.returnHint}>
            Jika Anda belum punya akun Webzoka, kami akan membuatnya saat Anda melanjutkan dengan Google. Akses aplikasi mengikuti izin akun Anda.
          </p>
        )}
      </form>
      <p className={styles.returnHint}>{signup ? 'Atau daftar dengan email' : 'Atau masuk dengan email'}</p>
    </>
  )
}
