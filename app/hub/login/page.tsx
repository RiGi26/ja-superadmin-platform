import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { Headset, LayoutGrid, ReceiptText, UserRound } from 'lucide-react'
import { GOOGLE_DEV_PATH, googleDevConfig, googleDevLocalHeaders } from '@/lib/google-oauth-dev'
import { createClient } from '@/lib/supabase/server'
import { safeHubReturnPath } from '@/lib/hub-return-path'
import { publicHubHref } from '@/lib/hub-navigation'
import { logoutHubAccount } from '../account/actions'
import { HubLoginForm } from './HubLoginForm'
import { GoogleSocialEntry } from './GoogleSocialEntry'
import { GOOGLE_SOCIAL_RUNTIME_ENABLED } from '@/lib/google-social-release'
import styles from './login.module.css'

export default async function HubLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; message?: string; provider?: string }>
}) {
  const query = await searchParams
  const next = safeHubReturnPath(query.next)
  const requestHeaders = await headers()
  const host = requestHeaders.get('host')
  const href = (path: string) => publicHubHref(path, host)

  if (process.env.NODE_ENV !== 'production' && process.env.HUB_PREVIEW_MODE === 'true') {
    redirect('/hub')
  }

  const db = await createClient()
  const snapshot = await db.auth.getSession()
  const token = snapshot.data.session?.access_token
  let invalidSession = false
  if (token) {
    const [{ data }, identity] = await Promise.all([
      db.auth.getClaims(token).catch(() => ({ data: null })),
      db.auth.getUser(token).catch(() => null),
    ])
    if (data?.claims?.sub) {
      const user = identity?.data.user
      if (!identity?.error && user?.email && user.email_confirmed_at && !user.is_anonymous && user.id === data.claims.sub) {
        redirect(href(next ?? (data.claims.user_role === 'superadmin' ? '/dashboard' : '/hub/account')))
      }
      invalidSession = true
    }
  }

  const autoGoogle =
    GOOGLE_SOCIAL_RUNTIME_ENABLED &&
    query.provider === 'google' &&
    !query.message &&
    !invalidSession

  if (autoGoogle) {
    const emailLoginHref = href(`/hub/login${next ? `?next=${encodeURIComponent(next)}` : ''}`)
    return (
      <main className={styles.handoffScreen} lang="id">
        <section className={styles.handoffCard} aria-labelledby="google-handoff-title">
          <div className={styles.handoffBrand}>
            <Image src="/webzoka-mark.png" alt="" width={36} height={36} decoding="sync" priority unoptimized />
            <span className={styles.handoffWordmark} translate="no">webzoka</span>
          </div>
          <div className={styles.handoffSpinner} aria-hidden="true" />
          <h1 id="google-handoff-title" className={styles.handoffTitle}>
            Menghubungkan ke Google
          </h1>
          <p className={styles.handoffSubtitle} role="status" aria-live="polite">
            {next === '/hub/account?view=systems&launch=stock'
              ? 'Mengarahkan ke akun Google untuk membuka Webzoka Business…'
              : 'Mengarahkan ke akun Google Anda…'}
          </p>
          <GoogleSocialEntry enabled={GOOGLE_SOCIAL_RUNTIME_ENABLED} next={next} compact />
          <Link className={styles.handoffEmailLink} href={emailLoginHref}>
            Masuk dengan email
          </Link>
        </section>
      </main>
    )
  }

  return (
    <div className={styles.page} lang="id">
      <a className={styles.skipLink} href="#hub-login">Langsung ke formulir masuk</a>
      <header className={styles.header}>
        <a className={styles.brand} href="https://www.webzoka.com" aria-label="Beranda Webzoka">
          <Image src="/logo-rocket.png" alt="" width={44} height={44} priority unoptimized />
          <span className={styles.wordmark} translate="no">webzoka</span>
        </a>
        <nav aria-label="Navigasi publik">
          <Link className={styles.storeLink} href={href('/hub/store')}>
            Jelajahi produk
          </Link>
        </nav>
      </header>

      <main className={styles.main}>
        <div className={styles.layout}>
          <section className={styles.formPanel} aria-labelledby="hub-login-title">
            <h1 id="hub-login-title" className={styles.title}>Masuk ke Customer Hub</h1>
            <p className={styles.intro}>
              Buka aplikasi, kelola langganan, dan lihat tagihan Anda.
            </p>
            {query.message === 'password_updated' ? (
              <p className={styles.formSuccess} role="status" aria-live="polite">
                Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru.
              </p>
            ) : null}
            {invalidSession ? (
              <p className={styles.formError} role="alert">
                Sesi belum dapat diverifikasi. Verifikasi email Anda atau masuk kembali.
              </p>
            ) : null}
            {query.message === 'google_failed' ? (
              <p className={styles.formError} role="alert">
                Kami belum dapat menghubungkan akun Google Anda. Coba lagi.
              </p>
            ) : null}
            {query.message === 'google_session' ? (
              <form action={logoutHubAccount}>
                <p className={styles.formError} role="alert">
                  Sesi Hub di browser ini tidak cocok dengan akun Google yang Anda pilih. Keluar dulu, lalu masuk kembali.
                </p>
                <button type="submit" className={styles.secondaryButton}>Keluar dari sesi Hub di browser ini</button>
              </form>
            ) : null}
            <GoogleSocialEntry enabled={GOOGLE_SOCIAL_RUNTIME_ENABLED} next={next} />
            <HubLoginForm next={next} forgotHref={href('/hub/forgot-password')} />
            {!next && googleDevConfig(process.env) && googleDevLocalHeaders(requestHeaders) ? (
              <form method="post" action={`${GOOGLE_DEV_PATH}/start`} className={styles.devForm}>
                <button type="submit" className={styles.secondaryButton}>
                  Masuk dengan Google (uji lokal)
                </button>
                <p className={styles.returnHint}>Sesi uji ini belum memberikan akses perusahaan.</p>
              </form>
            ) : null}
            {query.message === 'google_dev_failed' ? (
              <p className={styles.formError} role="alert">
                Sesi Google belum dapat diverifikasi. Mulai kembali melalui tombol Google.
              </p>
            ) : null}
            <p className={styles.signup}>
              Belum punya akun? <Link href={href(`/hub/signup${next ? `?next=${encodeURIComponent(next)}` : ''}`)}>Buat akun</Link>
            </p>
          </section>

          <aside className={styles.storyPanel} aria-labelledby="hub-story-title">
            <p className={styles.storyContext}><span aria-hidden="true" />Ruang pelanggan Webzoka</p>
            <h2 id="hub-story-title" className={styles.storyTitle}>Urus layanan bisnis,<br />dari satu tempat.</h2>
            <p className={styles.storyIntro}>
              Satu akun untuk semua akses
            </p>
            <div className={styles.hubMap} role="img" aria-label="Satu akun Webzoka menghubungkan sistem bisnis, tagihan, dan bantuan.">
              <div className={styles.mapAccount}><UserRound aria-hidden="true" />Akun Webzoka Anda</div>
              <div className={styles.mapStructure}>
                <svg className={styles.mapConnectors} viewBox="0 0 360 32" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M180 0v14M57.33 14h245.34M57.33 14v18M180 14v18M302.67 14v18" />
                </svg>
                <div className={styles.mapDestinations}>
                  <span>Aplikasi</span><span>Tagihan</span><span>Bantuan</span>
                </div>
              </div>
            </div>
            <ul className={styles.benefits}>
              <li><LayoutGrid aria-hidden="true" /><div><strong>Aplikasi Anda</strong><p>Buka layanan yang terhubung ke akun Anda.</p></div></li>
              <li><ReceiptText aria-hidden="true" /><div><strong>Tagihan &amp; langganan</strong><p>Lihat paket dan status pembayaran Anda.</p></div></li>
              <li><Headset aria-hidden="true" /><div><strong>Bantuan Webzoka</strong><p>Hubungi tim kami saat membutuhkan bantuan.</p></div></li>
            </ul>
          </aside>
        </div>
        <footer className={styles.footer}>
          <p>© {new Date().getFullYear()} Webzoka</p>
          <a href="https://www.webzoka.com/privacy/">Kebijakan privasi</a>
        </footer>
      </main>
    </div>
  )
}
