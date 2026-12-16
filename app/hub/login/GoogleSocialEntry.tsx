'use client'

import { useEffect, useState, type FormEvent } from 'react'
import styles from './login.module.css'

export function GoogleSocialEntry({ enabled, next, signup = false }: { enabled: boolean; next?: string | null; signup?: boolean }) {
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const restore = () => setPending(false)
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])

  if (!enabled) return null

  const noticeId = signup ? 'google-signup-notice' : 'google-login-notice'
  const label = signup ? 'Daftar dengan Google' : 'Masuk dengan Google'
  function submit(event: FormEvent<HTMLFormElement>) {
    if (pending) event.preventDefault()
    else setPending(true)
  }

  return (
    <>
      <form method="post" action="/api/auth/social/google/start" className={styles.devForm}
        onSubmit={submit} aria-label={label} aria-describedby={noticeId} aria-busy={pending}>
        <input type="hidden" name="next" value={next ?? '/hub/account'} />
        <button type="submit" className={styles.secondaryButton} disabled={pending}>
          {pending ? 'Menghubungkan ke Google…' : label}
        </button>
        <p id={noticeId} className={styles.returnHint}>
          Jika Anda belum punya akun Webzoka, kami akan membuatnya saat Anda melanjutkan dengan Google. Akses aplikasi mengikuti izin akun Anda.
        </p>
      </form>
      <p className={styles.returnHint}>{signup ? 'Atau daftar dengan email' : 'Atau masuk dengan email'}</p>
    </>
  )
}
