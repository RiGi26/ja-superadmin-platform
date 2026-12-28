import Link from 'next/link'
import { ArrowRight, Box, Check, GraduationCap, Info, Plus, ReceiptText, ShieldCheck, UserRound } from 'lucide-react'
import { STOCK_E1_APP_ORIGIN } from '@/lib/e1-realm'
import { stockCheckoutPath, STOCK_BASIC_PLAN_ID, STOCK_PRO_PLAN_ID } from '@/lib/stock-purchase-policy'
import { formatStockBillingDate } from '@/lib/stock-invoice-display'
import { cancelStockDowngradeAction, scheduleStockDowngradeAction } from '../account/actions'
import { HubNavigation, type HubNavigationItem } from './HubNavigation'
import styles from './stock-store-v2.module.css'

export type StockStoreQuote = {
  salesEnabled: boolean
  sandbox?: boolean
  loginRequired?: boolean
  preparationPlanId?: string | null
  plans: readonly {
    id: string
    tierDisplayName: string
    publicTier: string
    priceMonthly: number
    features: readonly string[]
  }[]
}

export type StockPlanContext = {
  companyId: string
  companyName: string
  activation: 'not_started' | 'pending' | 'active' | 'suspended'
  currentPlanId: string | null
  expiresAt: string | null
  scheduledPlanId: string | null
  activeSeatsUsed: number | null
  hasOpenInvoice: boolean
}

const help = 'https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20bertanya%20tentang%20paket%20Webzoka%20Business.'
const changePlanHelp = 'https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20mengubah%20paket%20Webzoka%20Business%20saya.'
const lmsHelp = 'https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20bertanya%20tentang%20paket%20Webzoka%20LMS.'
const money = (value: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value)

const PLAN_CHANGE_NOTICES: Record<string, { title: string; detail: string; tone: 'ok' | 'warn' | 'error'; teamLink?: boolean }> = {
  scheduled: {
    title: 'Turun paket ke Basic dijadwalkan',
    detail: 'Tidak ada biaya hari ini. Paket Pro dan seluruh fiturnya tetap aktif hingga akhir masa berlaku.',
    tone: 'ok',
  },
  cancelled: {
    title: 'Jadwal turun paket dibatalkan',
    detail: 'Langganan Anda tetap menggunakan paket Pro.',
    tone: 'ok',
  },
  seats_exceeded: {
    title: 'Sesuaikan jumlah operator aktif terlebih dahulu',
    detail: 'Paket Basic dibatasi 1 akun operator aktif. Nonaktifkan karyawan atau batalkan undangan terbuka di halaman Tim & Akses Webzoka Business.',
    tone: 'warn',
    teamLink: true,
  },
  open_invoice: {
    title: 'Masih ada tagihan yang terbuka',
    detail: 'Selesaikan atau periksa tagihan yang sedang menunggu pembayaran di halaman Tagihan & Langganan.',
    tone: 'warn',
  },
  not_eligible: {
    title: 'Perubahan paket tidak tersedia untuk status saat ini',
    detail: 'Pastikan langganan Pro Anda masih aktif sebelum menjadwalkan turun paket.',
    tone: 'error',
  },
  denied: {
    title: 'Akses pemilik usaha belum terverifikasi',
    detail: 'Masuk ulang dengan akun pemilik usaha, lalu coba kembali.',
    tone: 'error',
  },
  unavailable: {
    title: 'Perubahan paket belum dapat diproses',
    detail: 'Muat ulang halaman atau coba beberapa saat lagi.',
    tone: 'error',
  },
}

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
  planContext = null,
  planChangeNotice = null,
  systemsHref = '/hub/account?view=systems',
  billingHref = '/hub/account?view=billing',
  embedded = false,
}: {
  quote: StockStoreQuote | null
  activePlanId?: string | null
  pendingPlanId?: string | null
  planContext?: StockPlanContext | null
  planChangeNotice?: string | null
  systemsHref?: string
  billingHref?: string
  embedded?: boolean
}) {
  const plans = quote?.plans ?? []
  const salesEnabled = quote?.salesEnabled === true
  const effectiveActiveId = activePlanId ?? (planContext?.activation === 'active' ? planContext.currentPlanId : null)
  const effectivePendingId = pendingPlanId ?? (planContext?.activation === 'pending' ? planContext.currentPlanId : null)
  const effectiveSuspendedId = !effectiveActiveId && !effectivePendingId && planContext?.activation === 'suspended'
    ? planContext.currentPlanId
    : null
  const matchedActive = effectiveActiveId ? plans.find((plan) => plan.id === effectiveActiveId) ?? null : null
  const matchedPending = !matchedActive && effectivePendingId ? plans.find((plan) => plan.id === effectivePendingId) ?? null : null
  const hasCurrentPlan = Boolean(matchedActive || matchedPending)
  const currentPlanName = matchedActive?.tierDisplayName ?? matchedPending?.tierDisplayName ?? null
  const scheduledPlanId = planContext?.scheduledPlanId ?? null
  const scheduledPlan = scheduledPlanId ? plans.find((plan) => plan.id === scheduledPlanId) ?? null : null
  const expiresLabel = planContext?.expiresAt ? formatStockBillingDate(planContext.expiresAt) : null
  const seatsExceedBasic = typeof planContext?.activeSeatsUsed === 'number' && planContext.activeSeatsUsed > 1
  const noticeMeta = planChangeNotice ? PLAN_CHANGE_NOTICES[planChangeNotice] ?? null : null
  const teamManageUrl = `${STOCK_E1_APP_ORIGIN}/dashboard/tim`
  const renewalTeamUrl = planContext?.companyId
    ? `${STOCK_E1_APP_ORIGIN}/perpanjangan/tim?company=${planContext.companyId}`
    : teamManageUrl

  const questions = [
    ['Bagaimana cara upgrade atau turun paket?', 'Upgrade dari Basic ke Pro aktif langsung setelah pembayaran terverifikasi, dan sisa masa aktif Basic tetap ditambahkan. Untuk turun dari Pro ke Basic, Anda dapat menjadwalkannya di akhir periode aktif tanpa biaya hari ini (dengan batas 1 akun operator aktif).'],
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
          Pembayaran sedang dalam tahap uji coba. Belum ada biaya yang ditagihkan.
        </p>
      )}

      {noticeMeta && (
        <div
          className={`${styles.feedbackBanner} ${noticeMeta.tone === 'warn' ? styles.feedbackBannerWarn : noticeMeta.tone === 'error' ? styles.feedbackBannerError : ''}`}
          role={noticeMeta.tone === 'error' ? 'alert' : 'status'}
        >
          <div className={styles.feedbackText}>
            <strong>{noticeMeta.title}</strong>
            <span>{noticeMeta.detail}</span>
          </div>
          {noticeMeta.teamLink && (
            <a
              className={`${styles.secondary} ${styles.feedbackAction}`}
              href={teamManageUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Buka Tim &amp; Akses
            </a>
          )}
        </div>
      )}

      {matchedActive && scheduledPlan && planContext?.companyId && (
        <div className={`${styles.feedbackBanner} ${styles.feedbackBannerWarn}`} role="status">
          <div className={styles.feedbackText}>
            <strong>Dijadwalkan turun ke {scheduledPlan.tierDisplayName}</strong>
            <span>
              Paket {matchedActive.tierDisplayName} tetap aktif{expiresLabel ? ` sampai ${expiresLabel}` : ' hingga akhir periode'}. Anda dapat membatalkan jadwal ini kapan saja sebelum periode berakhir.
            </span>
          </div>
          <form className={styles.feedbackAction} action={cancelStockDowngradeAction}>
            <input type="hidden" name="company" value={planContext.companyId} />
            <input type="hidden" name="returnView" value="products" />
            <button className={styles.secondary} type="submit">
              Batalkan jadwal
            </button>
          </form>
        </div>
      )}

      <section id="stock-packages" className={`${styles.section} ${styles.sectionFirst}`} aria-labelledby="plans-title">
        <div className={styles.sectionHead}>
          <h2 id="plans-title">{embedded ? 'Webzoka Business' : 'Pilihan paket bulanan'}</h2>
          <p>
            {matchedActive
              ? `Paket aktif: ${matchedActive.tierDisplayName}${expiresLabel ? ` · berlaku hingga ${expiresLabel}` : ''}`
              : matchedPending
                ? `Sedang diaktifkan: ${matchedPending.tierDisplayName}`
                : effectiveSuspendedId
                  ? 'Masa aktif berakhir · pilih paket untuk memperpanjang'
                  : 'Tanpa debit otomatis'}
          </p>
        </div>

        {plans.length === 2 ? (
          <div className={styles.plans}>
            {plans.map((plan) => {
              const isCurrentActive = matchedActive?.id === plan.id
              const isCurrentPending = matchedPending?.id === plan.id
              const isScheduledTarget = Boolean(matchedActive && scheduledPlanId === plan.id)
              const isSuspendedPrevious = Boolean(effectiveSuspendedId === plan.id)
              const canImmediateUpgrade = Boolean(
                matchedActive &&
                matchedActive.id === STOCK_BASIC_PLAN_ID &&
                plan.id === STOCK_PRO_PLAN_ID &&
                planContext?.companyId &&
                salesEnabled,
              )
              const canScheduleDowngrade = Boolean(
                matchedActive &&
                matchedActive.id === STOCK_PRO_PLAN_ID &&
                plan.id === STOCK_BASIC_PLAN_ID &&
                planContext?.companyId,
              )
              const canRenewSwitch = Boolean(
                planContext?.activation === 'suspended' &&
                planContext.companyId &&
                salesEnabled,
              )

              const cardClass = isCurrentActive
                ? `${styles.plan} ${styles.activePlan}`
                : isCurrentPending
                  ? `${styles.plan} ${styles.pendingPlan}`
                  : isScheduledTarget
                    ? `${styles.plan} ${styles.scheduledPlan}`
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
                    ) : isScheduledTarget ? (
                      <span className={`${styles.tierTag} ${styles.scheduledTag}`}>Dijadwalkan</span>
                    ) : isSuspendedPrevious ? (
                      <span className={`${styles.tierTag} ${styles.expiredTag}`}>Masa aktif berakhir</span>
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
                      {scheduledPlan && expiresLabel && (
                        <p className={styles.availabilityNote}>
                          Aktif di {plan.tierDisplayName} hingga {expiresLabel}, lalu beralih ke {scheduledPlan.tierDisplayName}.
                        </p>
                      )}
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
                  ) : canImmediateUpgrade && planContext ? (
                    <>
                      <Link
                        className={styles.primary}
                        href={stockCheckoutPath(plan.id, planContext.companyId)}
                      >
                        Upgrade ke {plan.tierDisplayName}
                      </Link>
                      <p className={styles.availabilityNote}>
                        Aktif langsung ke {plan.tierDisplayName}. Sisa masa aktif Basic tetap ditambahkan.
                      </p>
                    </>
                  ) : canScheduleDowngrade && planContext ? (
                    isScheduledTarget ? (
                      <>
                        <form className={styles.planActionForm} action={cancelStockDowngradeAction}>
                          <input type="hidden" name="company" value={planContext.companyId} />
                          <input type="hidden" name="returnView" value="products" />
                          <button className={styles.secondary} type="submit">
                            Batalkan jadwal ke {plan.tierDisplayName}
                          </button>
                        </form>
                        <p className={styles.availabilityNote}>
                          Berlaku mulai {expiresLabel ?? 'akhir periode aktif'} tanpa biaya hari ini.
                        </p>
                      </>
                    ) : seatsExceedBasic ? (
                      <>
                        <a
                          className={styles.secondary}
                          href={teamManageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Atur Tim &amp; Akses di Business
                          <span className={styles.srOnly}> — membuka di tab baru</span>
                        </a>
                        <p className={styles.availabilityNote}>
                          Paket Basic hanya untuk 1 operator aktif (saat ini {planContext.activeSeatsUsed} akun/undangan aktif). Kurangi tim terlebih dahulu sebelum turun paket.
                        </p>
                      </>
                    ) : (
                      <>
                        <form className={styles.planActionForm} action={scheduleStockDowngradeAction}>
                          <input type="hidden" name="company" value={planContext.companyId} />
                          <input type="hidden" name="plan" value={plan.id} />
                          <input type="hidden" name="returnView" value="products" />
                          <button className={styles.secondary} type="submit">
                            Jadwalkan turun ke {plan.tierDisplayName}
                          </button>
                        </form>
                        <p className={styles.availabilityNote}>
                          Tanpa biaya hari ini. Paket Pro tetap aktif hingga {expiresLabel ?? 'akhir periode'}.
                        </p>
                      </>
                    )
                  ) : canRenewSwitch && planContext ? (
                    plan.id === STOCK_BASIC_PLAN_ID && seatsExceedBasic ? (
                      <>
                        <a
                          className={styles.secondary}
                          href={renewalTeamUrl}
                          referrerPolicy="no-referrer"
                        >
                          Sesuaikan Tim di Business
                        </a>
                        <p className={styles.availabilityNote}>
                          Paket Basic hanya untuk 1 operator aktif (saat ini {planContext.activeSeatsUsed}). Sesuaikan tim sebelum perpanjang dengan Basic.
                        </p>
                      </>
                    ) : (
                      <>
                        <Link
                          className={
                            scheduledPlanId === plan.id || (!scheduledPlanId && isSuspendedPrevious)
                              ? styles.primary
                              : styles.secondary
                          }
                          href={stockCheckoutPath(plan.id, planContext.companyId)}
                        >
                          Perpanjang dengan {plan.tierDisplayName}
                        </Link>
                        <p className={styles.availabilityNote}>
                          {scheduledPlanId === plan.id
                            ? 'Sesuai jadwal perubahan paket Anda.'
                            : 'Langganan aktif kembali segera setelah pembayaran terverifikasi.'}
                        </p>
                      </>
                    )
                  ) : hasCurrentPlan ? (
                    <>
                      <a
                        className={styles.secondary}
                        href={changePlanHelp}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Konsultasi pindah ke {plan.tierDisplayName}
                        <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
                      </a>
                      <p className={styles.availabilityNote}>
                        Paket aktif Anda saat ini: {currentPlanName}.
                      </p>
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
                      ) : quote?.loginRequired ? (
                        <Link
                          className={plan.publicTier === 'pro' ? styles.primary : styles.secondary}
                          href={stockCheckoutPath(plan.id)}
                        >
                          Masuk &amp; Pilih {plan.tierDisplayName}
                        </Link>
                      ) : quote?.preparationPlanId === plan.id ? (
                        <Link className={styles.secondary} href={stockCheckoutPath(plan.id)}>
                          Siapkan usaha {plan.tierDisplayName}
                        </Link>
                      ) : (
                        <>
                          <a
                            className={styles.secondary}
                            href={help}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Konsultasi paket {plan.tierDisplayName}
                            <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
                          </a>
                          <p className={styles.availabilityNote} id={`stock-purchase-${plan.id}`}>
                            Langganan mandiri belum dibuka.
                          </p>
                        </>
                      )}
                      {(salesEnabled || quote?.loginRequired || quote?.preparationPlanId === plan.id) && (
                        <a
                          className={styles.consultationLink}
                          href={help}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Konsultasi paket {plan.tierDisplayName}
                          <span className={styles.srOnly}> — membuka WhatsApp di tab baru</span>
                        </a>
                      )}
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

        {!hasCurrentPlan && !effectiveSuspendedId && (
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
              : quote?.loginRequired
                ? 'Masuk atau buat akun Webzoka untuk memulai langganan.'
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
  planContext = null,
}: {
  quote: StockStoreQuote | null
  activePlanId?: string | null
  pendingPlanId?: string | null
  planContext?: StockPlanContext | null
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
            planContext={planContext}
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
