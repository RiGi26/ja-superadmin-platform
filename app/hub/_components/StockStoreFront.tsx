import Link from 'next/link'
import { ArrowRight, Box, Check, GraduationCap, Info, Plus, ReceiptText, ShieldCheck, UserRound } from 'lucide-react'
import { stockCheckoutPath } from '@/lib/stock-purchase-policy'
import { HubNavigation, type HubNavigationItem } from './HubNavigation'
import styles from './stock-store-v2.module.css'

export type StockStoreQuote = {
  salesEnabled: boolean
  sandbox?: boolean
  preparationPlanId?: string | null
  plans: readonly {
    id: string
    tierDisplayName: string
    publicTier: string
    priceMonthly: number
    features: readonly string[]
  }[]
}

const help = 'https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20bertanya%20tentang%20paket%20Webzoka%20Business.'
const changePlanHelp = 'https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20mengubah%20paket%20Webzoka%20Business%20saya.'
const lmsHelp = 'https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20bertanya%20tentang%20paket%20Webzoka%20LMS.'
const money = (value: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value)

const items: HubNavigationItem[] = [
  { id: 'stock-packages', label: 'Paket Business', href: '#stock-packages', icon: 'billing' },
  { id: 'produk-lain', label: 'Produk lainnya', href: '#produk-lain', icon: 'store' },
  { id: 'features', label: 'Ringkasan fitur', href: '#features', icon: 'systems' },
  { id: 'stock-faq', label: 'FAQ', href: '#stock-faq', icon: 'support' },
]

const workflows = [
  {
    Icon: ReceiptText,
    title: 'Saat pesanan masuk',
    description: 'Kelola pesanan dan katalog, lalu siapkan invoice dan label pengiriman.',
    tier: 'Termasuk Basic',
  },
  {
    Icon: Box,
    title: 'Saat stok perlu dipantau',
    description: 'Pantau stok, nomor lot, kedaluwarsa, dan hasil stok opname dalam pencatatan persediaan.',
    tier: 'Termasuk Basic',
  },
  {
    Icon: UserRound,
    title: 'Saat tim bertambah',
    description: 'Gunakan tiga akun operator aktif, kelola pemasok dan purchase order, serta pantau laporan keuangan dan arus kas.',
    tier: 'Termasuk Pro',
  },
]

export function StockCatalogContent({
  quote,
  activePlanId = null,
  pendingPlanId = null,
  systemsHref = '/hub/account?view=systems',
  billingHref = '/hub/account?view=billing',
  embedded = false,
}: {
  quote: StockStoreQuote | null
  activePlanId?: string | null
  pendingPlanId?: string | null
  systemsHref?: string
  billingHref?: string
  embedded?: boolean
}) {
  const plans = quote?.plans ?? []
  const salesEnabled = quote?.salesEnabled === true
  const matchedActive = activePlanId ? plans.find((plan) => plan.id === activePlanId) ?? null : null
  const matchedPending = !matchedActive && pendingPlanId ? plans.find((plan) => plan.id === pendingPlanId) ?? null : null
  const hasCurrentPlan = Boolean(matchedActive || matchedPending)
  const currentPlanName = matchedActive?.tierDisplayName ?? matchedPending?.tierDisplayName ?? null

  const questions = [
    ['Bagaimana memulai uji coba 14 hari?', 'Hubungi tim Webzoka lewat WhatsApp untuk memastikan ketersediaan dan cakupan fitur uji coba. Uji coba terpisah dari langganan berbayar.'],
    ['Apakah saya langsung ditagih setelah uji coba?', 'Tidak. Tidak ada tagihan atau debit otomatis setelah uji coba selesai.'],
    ['Apa bedanya akun Webzoka dan uji coba Webzoka Business?', 'Akun dan usaha di Customer Hub tidak otomatis memulai uji coba, langganan, atau pembayaran produk.'],
    ['Bagaimana memilih Basic atau Pro?', 'Pilih Basic untuk pesanan dan persediaan (1 operator aktif). Pilih Pro untuk menambahkan pembelian, laporan keuangan, dan 3 akun operator aktif.'],
    [
      'Apakah paket baru sudah dapat dibeli?',
      salesEnabled
        ? 'Pilih paket, masuk ke akun, lalu siapkan usaha. Webzoka Business diaktifkan setelah pembayaran terverifikasi. Pembayaran dilakukan bulanan tanpa debit otomatis.'
        : 'Pembelian mandiri paket baru belum dibuka. Harga ditampilkan sebagai informasi; hubungi tim Webzoka untuk konsultasi sebelum aktivasi.',
    ],
  ]

  const content = (
    <>
      {quote?.sandbox && (
        <p className={styles.sandboxNotice} role="status">
          <Info aria-hidden="true" />
          Mode simulasi pembayaran aktif. Tidak ada uang yang ditagihkan.
        </p>
      )}

      <section id="stock-packages" className={`${styles.section} ${styles.sectionFirst}`} aria-labelledby="plans-title">
        <div className={styles.sectionHead}>
          <h2 id="plans-title">{embedded ? 'Webzoka Business' : 'Pilihan paket bulanan'}</h2>
          <p>{matchedActive ? `Paket aktif: ${matchedActive.tierDisplayName}` : matchedPending ? `Sedang diaktifkan: ${matchedPending.tierDisplayName}` : 'Tanpa debit otomatis'}</p>
        </div>

        {plans.length === 2 ? (
          <div className={styles.plans}>
            {plans.map((plan) => {
              const isCurrentActive = matchedActive?.id === plan.id
              const isCurrentPending = matchedPending?.id === plan.id
              const cardClass = isCurrentActive
                ? `${styles.plan} ${styles.activePlan}`
                : isCurrentPending
                  ? `${styles.plan} ${styles.pendingPlan}`
                  : !hasCurrentPlan && plan.publicTier === 'pro'
                    ? `${styles.plan} ${styles.featuredPlan}`
                    : styles.plan

              return (
                <article className={cardClass} key={plan.id}>
                  <div className={styles.planTop}>
                    <p className={styles.purpose}>
                      {plan.publicTier === 'pro' ? 'Pembelian & keuangan' : 'Pesanan & persediaan'}
                    </p>
                    {isCurrentActive ? (
                      <span className={`${styles.tierTag} ${styles.activeTag}`}>Paket Anda</span>
                    ) : isCurrentPending ? (
                      <span className={`${styles.tierTag} ${styles.pendingTag}`}>Sedang diaktifkan</span>
                    ) : plan.publicTier === 'pro' ? (
                      <span className={styles.tierTag}>Tim kecil</span>
                    ) : null}
                  </div>
                  <h3>{plan.tierDisplayName}</h3>
                  <p className={styles.planIntro}>
                    {plan.publicTier === 'pro'
                      ? 'Untuk tiga akun operator aktif dengan kebutuhan pembelian dan laporan keuangan.'
                      : 'Untuk satu akun operator aktif yang mengelola pesanan, katalog, dan stok.'}
                  </p>
                  <p className={styles.price}>
                    {money(plan.priceMonthly)}
                    <small>/ bulan</small>
                  </p>

                  {isCurrentActive ? (
                    <>
                      <Link className={styles.primary} href={systemsHref} prefetch={false}>
                        Kelola di Aplikasi Saya
                      </Link>
                      <Link className={styles.consultationLink} href={billingHref} prefetch={false}>
                        Lihat tagihan
                      </Link>
                    </>
                  ) : isCurrentPending ? (
                    <>
                      <Link className={styles.secondary} href={systemsHref} prefetch={false}>
                        Lihat status aktivasi
                      </Link>
                      <p className={styles.availabilityNote}>
                        Pembayaran diterima. Anda tidak perlu membayar lagi.
                      </p>
                    </>
                  ) : hasCurrentPlan ? (
                    <>
                      <button className={styles.secondary} type="button" disabled>
                        Paket aktif Anda: {currentPlanName}
                      </button>
                      <p className={styles.availabilityNote}>
                        Perubahan paket dilakukan melalui tim Webzoka.
                      </p>
                      <a
                        className={styles.consultationLink}
                        href={changePlanHelp}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Konsultasi pindah ke {plan.tierDisplayName}
                        <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
                      </a>
                    </>
                  ) : (
                    <>
                      {salesEnabled ? (
                        <Link
                          className={plan.publicTier === 'pro' ? styles.primary : styles.secondary}
                          href={stockCheckoutPath(plan.id)}
                        >
                          Pilih {plan.tierDisplayName}
                        </Link>
                      ) : quote?.preparationPlanId === plan.id ? (
                        <Link className={styles.secondary} href={stockCheckoutPath(plan.id)}>
                          Siapkan usaha {plan.tierDisplayName}
                        </Link>
                      ) : (
                        <>
                          <button
                            className={styles.secondary}
                            type="button"
                            disabled
                            aria-describedby={`stock-purchase-${plan.id}`}
                          >
                            Pilih {plan.tierDisplayName}
                          </button>
                          <p className={styles.availabilityNote} id={`stock-purchase-${plan.id}`}>
                            Langganan mandiri belum dibuka.
                          </p>
                        </>
                      )}
                      <a
                        className={styles.consultationLink}
                        href={help}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Konsultasi paket {plan.tierDisplayName}
                        <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
                      </a>
                    </>
                  )}

                  <div className={styles.planFeatures}>
                    <p>Termasuk</p>
                    <ul>
                      {plan.features.map((feature) => (
                        <li key={feature}>
                          <Check aria-hidden="true" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <p className={styles.unavailable} role="status">
            Harga paket belum dapat diverifikasi. Hubungi tim Webzoka untuk informasi paket.
          </p>
        )}

        {!hasCurrentPlan && (
          <div className={styles.trialStrip}>
            <div className={styles.trialInfo}>
              <ShieldCheck aria-hidden="true" />
              <div>
                <strong>Uji coba 14 hari terpisah dari paket berbayar.</strong>
                <p>Tanpa kartu kredit dan tanpa tagihan otomatis. Ketersediaan dikonfirmasi melalui tim Webzoka.</p>
              </div>
            </div>
            <a className={styles.textLink} href={help} target="_blank" rel="noopener noreferrer">
              Tanya uji coba<ArrowRight aria-hidden="true" />
              <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
            </a>
          </div>
        )}

        <p className={styles.footnote}>
          <strong>
            {salesEnabled
              ? 'Pembayaran bulanan tanpa debit otomatis.'
              : 'Pembelian mandiri paket baru belum dibuka.'}
          </strong>{' '}
          Harga berlaku per bulan; pembayaran tahunan belum tersedia untuk paket ini.
        </p>
      </section>

      <section id="produk-lain" className={styles.section} aria-labelledby="other-products-title">
        <div className={styles.sectionHead}>
          <h2 id="other-products-title">Produk Webzoka lainnya</h2>
        </div>
        <div className={styles.catalogPanel}>
          <div className={styles.catalogRow}>
            <div className={styles.catalogIdentity}>
              <span className={styles.catalogMark}>
                <GraduationCap aria-hidden="true" />
              </span>
              <div>
                <strong>Webzoka LMS</strong>
                <small>Portal belajar, kelas, jadwal, dan progres siswa untuk lembaga atau akademi.</small>
              </div>
            </div>
            <div className={styles.catalogEnd}>
              <span className={styles.statusPill}>Via konsultasi</span>
              <a className={styles.textLink} href={lmsHelp} target="_blank" rel="noopener noreferrer">
                Tanya paket LMS<ArrowRight aria-hidden="true" />
                <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className={styles.section} aria-labelledby="features-title">
        <div className={styles.sectionHead}>
          <h2 id="features-title">Ringkasan fitur Business</h2>
          <p>Alur dari pesanan masuk sampai laporan</p>
        </div>
        <div className={styles.workflows}>
          {workflows.map(({ Icon, title, description, tier }) => (
            <article key={title}>
              <Icon aria-hidden="true" />
              <h3>{title}</h3>
              <p>{description}</p>
              <span>{tier}</span>
            </article>
          ))}
        </div>
      </section>

      <section id="stock-faq" className={styles.section} aria-labelledby="faq-title">
        <div className={styles.sectionHead}>
          <h2 id="faq-title">Pertanyaan umum</h2>
        </div>
        <div className={styles.faqPanel}>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <Plus aria-hidden="true" />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  )

  return embedded ? <div className={styles.embeddedRoot}>{content}</div> : content
}

export function StockStoreFront({
  quote,
  activePlanId = null,
  pendingPlanId = null,
}: {
  quote: StockStoreQuote | null
  activePlanId?: string | null
  pendingPlanId?: string | null
}) {
  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#store-main">Lewati ke konten utama</a>
      <HubNavigation
        label="Produk & Paket"
        home="/hub/store"
        items={items}
        current="stock-packages"
        footer={
          <div>
            <Link className={styles.primary} href="/hub/account">
              <UserRound aria-hidden="true" />
              Buka Customer Hub
            </Link>
            <a className={styles.parentLink} href="https://www.webzoka.com">Kembali ke webzoka.com</a>
          </div>
        }
      />
      <div className={styles.canvas}>
        <main id="store-main" tabIndex={-1} className={styles.wrap}>
          <header className={styles.header}>
            <div>
              <p className={styles.eyebrow}>Produk &amp; Paket</p>
              <h1 id="store-title">Webzoka Business</h1>
              <p className={styles.lead}>
                Bandingkan paket bulanan untuk pesanan, stok, pembelian, dan laporan keuangan usaha Anda.
              </p>
            </div>
          </header>

          <StockCatalogContent
            quote={quote}
            activePlanId={activePlanId}
            pendingPlanId={pendingPlanId}
          />

          <footer className={styles.footer}>
            <p>© {new Date().getFullYear()} Webzoka</p>
            <nav aria-label="Informasi Produk">
              <Link href="/hub/faq">FAQ Customer Hub</Link>
              <a href="https://www.webzoka.com/privacy/">Kebijakan privasi</a>
              <a href="https://www.webzoka.com">Webzoka.com</a>
            </nav>
          </footer>
        </main>
      </div>
    </div>
  )
}
