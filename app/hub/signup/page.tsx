import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { ShieldCheck } from 'lucide-react'
import { HubSignupForm } from './HubSignupForm'
import { GOOGLE_SOCIAL_RUNTIME_ENABLED } from '@/lib/google-social-release'
import styles from '../login/login.module.css'
import signup from './signup.module.css'
import { safeRegistrationReturn } from '@/lib/stock-purchase-policy'
import { publicHubHref } from '@/lib/hub-navigation'

export const metadata = { title: 'Buat Akun | Webzoka Customer Hub', referrer: 'same-origin' as const, robots: { index: false, follow: false } }

export default async function HubSignupPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const query = await searchParams
  const next = safeRegistrationReturn(query.next)
  const host = (await headers()).get('host')
  const href = (path: string) => publicHubHref(path, host)
  const db = await createClient()
  const { data } = await db.auth.getClaims()
  if (data?.claims?.sub) redirect(href(next ?? '/hub/account'))

  return (
    <div className={`${styles.page} ${signup.page}`} lang="id">
      <a className={styles.skipLink} href="#signup-name">Langsung ke formulir pendaftaran</a>
      <header className={`${styles.header} ${signup.header}`}>
        <a className={`${styles.brand} ${signup.brand}`} href="https://www.webzoka.com" aria-label="Beranda Webzoka">
          <Image src="/webzoka-v2.png" alt="Webzoka" width={111} height={24} priority unoptimized />
        </a>
        <nav aria-label="Navigasi publik"><Link className={`${styles.storeLink} ${signup.storeLink}`} href={href('/hub/store')}>Jelajahi produk</Link></nav>
      </header>
      <main className={styles.main}>
        <div className={styles.layout}>
          <section className={`${styles.formPanel} ${signup.formPanel}`} aria-labelledby="signup-title">
            <HubSignupForm
              verificationFailed={query.error === 'verification_failed'}
              next={next}
              googleEnabled={GOOGLE_SOCIAL_RUNTIME_ENABLED}
              loginHref={href(`/hub/login${next ? `?next=${encodeURIComponent(next)}` : ''}`)}
              signupHref={href(`/hub/signup${next ? `?next=${encodeURIComponent(next)}` : ''}`)}
            />
          </section>
          <aside className={styles.storyPanel} aria-labelledby="signup-story-title">
            <p className={styles.storyContext}><span aria-hidden="true" />Ruang pelanggan Webzoka</p>
            <h2 className={styles.storyTitle} id="signup-story-title">Satu akun untuk<br />usaha Anda.</h2>
            <p className={styles.storyIntro}>Gunakan akun Webzoka untuk mengelola aplikasi dan tagihan.</p>
            <ol className={signup.journey}>
              <li><span className={signup.stepNumber} aria-hidden="true">01</span><div className={signup.stepCopy}><strong>Buat akun Webzoka</strong><p>{GOOGLE_SOCIAL_RUNTIME_ENABLED ? 'Pilih Google atau isi formulir pendaftaran.' : 'Isi formulir pendaftaran.'}</p></div></li>
              <li><span className={signup.stepNumber} aria-hidden="true">02</span><div className={signup.stepCopy}><strong>Jika mendaftar dengan email</strong><p>Buka tautan verifikasi dari email Anda di browser yang sama.</p></div></li>
              <li><span className={signup.stepNumber} aria-hidden="true">03</span><div className={signup.stepCopy}><strong>Masuk ke Customer Hub</strong><p>Tambahkan usaha Anda atau buka aplikasi yang tersedia untuk tim Anda.</p></div></li>
            </ol>
            <div className={signup.planNote}><ShieldCheck aria-hidden="true" /><div><strong>Mulai tanpa langganan produk</strong><p>Pendaftaran akun tidak menimbulkan tagihan.</p></div></div>
          </aside>
        </div>
        <footer className={styles.footer}><p>© {new Date().getFullYear()} Webzoka</p><a href="https://www.webzoka.com/privacy/">Kebijakan privasi</a></footer>
      </main>
    </div>
  )
}
