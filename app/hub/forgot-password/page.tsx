import Image from 'next/image'
import { headers } from 'next/headers'
import { publicHubHref } from '@/lib/hub-navigation'
import { HubAuthStory } from '../_components/HubAuthStory'
import { ForgotPasswordForm } from './ForgotPasswordForm'
import styles from '../hub.module.css'

export const metadata = {
  title: 'Lupa Kata Sandi | Webzoka Customer Hub',
  referrer: 'strict-origin' as const,
  robots: { index: false, follow: false },
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const [query, requestHeaders] = await Promise.all([searchParams, headers()])
  const loginHref = publicHubHref('/hub/login', requestHeaders.get('host'))

  return (
    <main className={styles.loginPage}>
      <HubAuthStory
        title="Pulihkan akses tanpa membagikan kata sandi."
        description="Webzoka mengirim tautan pribadi ke email akun Anda. Tautan tersebut hanya berlaku untuk pengaturan kata sandi."
      />
      <section className={styles.loginPanel}>
        <div className={styles.loginCard}>
          <div className={styles.mobileLoginBrand}>
            <Image src="/webzoka-mark.png" alt="" width={34} height={34} priority unoptimized />
            <span translate="no">webzoka</span>
          </div>
          <p className={styles.eyebrow}>Keamanan akun</p>
          <h2>Atur kata sandi</h2>
          <p className={styles.loginIntro}>
            Masukkan email Customer Hub. Kami tidak akan menampilkan apakah email terdaftar.
          </p>
          {query.error === 'invalid_link' ? (
            <p className={styles.formError} role="alert">
              Tautan sudah tidak berlaku. Minta tautan baru di bawah ini.
            </p>
          ) : null}
          <ForgotPasswordForm loginHref={loginHref} />
        </div>
      </section>
    </main>
  )
}
