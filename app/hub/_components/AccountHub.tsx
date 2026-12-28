import { randomUUID } from 'node:crypto'
import { canLinkGoogle, GOOGLE_SOCIAL_PATH } from '@/lib/google-social'
import Link from 'next/link'
import { ArrowRight, BadgeCheck, Building2, Check, HelpCircle, LayoutGrid, LogOut, MessageCircle, ReceiptText, Store } from 'lucide-react'
import { STOCK_E1_APP_ORIGIN } from '@/lib/e1-realm'
import { STOCK_MEMBERSHIP_RUNTIME_ENABLED } from '@/lib/stock-membership-protocol'
import type { HubAccount } from '@/lib/hub-account'
import { logoutHubAccount } from '../account/actions'
import { HubNavigation, type HubNavigationItem } from './HubNavigation'
import styles from './hub-interior.module.css'
import type { StockBillingAccount } from '@/lib/stock-self-payment'
import { HUB_PUBLIC_HOST, publicHubHref } from '@/lib/hub-navigation'
import { StockBillingPanel } from './StockBillingPanel'
import { AutoStockLaunch } from './AutoStockLaunch'
import { StockCatalogContent, type StockPlanContext, type StockStoreQuote } from './StockStoreFront'
import { STOCK_BASIC_PLAN_ID } from '@/lib/stock-purchase-policy'

export type AccountHubView = 'home' | 'systems' | 'products' | 'billing' | 'support'

const INVOICE_STATUS_LABEL: Record<string, string> = {
  paid: 'Lunas',
  unpaid: 'Belum dibayar',
  awaiting_payment: 'Menunggu pembayaran',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
}

function formatRupiahSafe(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value)
}

function formatDateSafe(value: unknown) {
  if (typeof value !== 'string' || !value) return '-'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return '-'
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed)
}

function invoiceStatusTone(status: string) {
  if (status === 'paid') return styles.status_paid
  if (status === 'unpaid' || status === 'awaiting_payment') return styles.status_awaiting_payment
  if (status === 'failed' || status === 'expired') return styles.status_failed
  return ''
}

export function AccountHub({ pilot, account, view, billing = null, storeQuote = null, planChangeNotice = null, lms = null, googleLinkFailed = false, autoLaunchStock = false, canonical = false }: { pilot?: { plan: { id: string; name: string; price: number }; paid: boolean; pending: boolean } | null; account: HubAccount & { googleLinkAllowed?: boolean }; view: AccountHubView; billing?: StockBillingAccount | null; storeQuote?: StockStoreQuote | null; planChangeNotice?: string | null; lms?: string | null; googleLinkFailed?: boolean; autoLaunchStock?: boolean; canonical?: boolean }) {
  const href = (path: string) => publicHubHref(path, canonical ? HUB_PUBLIC_HOST : null)
  const items: HubNavigationItem[] = [
    { id: 'home', label: 'Beranda', href: href('/hub/account'), icon: 'home' },
    { id: 'systems', label: 'Aplikasi Saya', href: href('/hub/account?view=systems'), icon: 'systems' },
    { id: 'store', label: 'Produk', href: href('/hub/account?view=products'), icon: 'store' },
    { id: 'billing', label: 'Tagihan & Langganan', href: href('/hub/account?view=billing'), icon: 'billing' },
    { id: 'support', label: 'Bantuan', href: href('/hub/account?view=support'), icon: 'support' },
  ]
  const systemsAccessReady = account.accessReady && billing?.status === 'ready'
  // The canonical billing reader independently verifies the current Owner and
  // every Company. The legacy E1 summary intentionally accepts only one v1
  // workspace; its unavailable result must not erase verified v2 workspaces.
  const ownedStock = billing?.status === 'ready' ? billing.workspaces : []
  const legacyWorkspace = account.workspace.status === 'ready' ? account.workspace : null
  const ready = ownedStock.length > 0 || legacyWorkspace !== null
  const title = ownedStock.length > 1 ? 'Data usaha'
    : ownedStock[0]?.companyName ?? legacyWorkspace?.companyName ?? 'Tambahkan usaha Anda'
  const initials = account.name.trim().charAt(0).toUpperCase() || 'W'
  const help = href('/hub/account?view=support')
  const paidWorkspace = ownedStock.length === 1 ? ownedStock[0]
    : legacyWorkspace ? ownedStock.find(workspace => workspace.companyId === legacyWorkspace.companyId) : null
  const workspaceDescription = ownedStock.length > 1
    ? 'Hubungi bantuan untuk memeriksa kepemilikan usaha.'
    : paidWorkspace?.activation === 'active'
    ? 'Webzoka Business aktif untuk usaha ini.'
    : paidWorkspace?.activation === 'pending'
      ? 'Pembayaran diterima. Aktivasi Webzoka Business sedang diproses.'
      : ready
    ? legacyWorkspace?.stockStatus === 'quarantined' ? 'Webzoka Business belum aktif. Periksa statusnya di Aplikasi Saya.' : 'Usaha sudah terdaftar. Webzoka Business belum aktif.'
    : 'Menambahkan usaha tidak memulai langganan atau menimbulkan tagihan.'
  const multiple = ownedStock.length > 1
  const unpaid = paidWorkspace?.invoices.some(i => i.status === 'unpaid' || i.status === 'awaiting_payment')
  const canCreate = !ready && account.accessReady && account.workspace.status === 'empty'
  const homeTitle = ready ? title : canCreate ? 'Tambahkan usaha Anda' : 'Periksa akses Anda'
  const homeDescription = ready || canCreate ? workspaceDescription : 'Data usaha belum dapat dimuat.'
  const systems = href('/hub/account?view=systems')
  function nextAction() {
    if (multiple) return { href: help, label: 'Hubungi bantuan', title: 'Periksa data usaha', detail: 'Kami perlu memastikan kepemilikan usaha Anda.' }
    if (paidWorkspace?.activation === 'pending') return {
      href: systems, label: 'Lihat aktivasi', title: 'Menunggu aktivasi', detail: 'Anda tidak perlu membayar lagi. Periksa aktivasi melalui Aplikasi Saya.',
    }
    if (unpaid) return {
      href: href('/hub/account?view=billing'), label: 'Lihat tagihan', title: 'Tagihan belum dibayar', detail: 'Periksa rincian tagihan sebelum melanjutkan pembayaran.',
    }
    if (paidWorkspace?.activation === 'active') return {
      href: systems, label: 'Aplikasi Saya', title: 'Mulai bekerja', detail: 'Pilih Buka Webzoka Business di halaman Aplikasi Saya.',
    }
    if (ready) return {
      href: systems, label: 'Lihat aplikasi', title: 'Akses Webzoka Business', detail: 'Periksa status aplikasi dan pilihan paket untuk usaha Anda.',
    }
    if (canCreate) return {
      href: href('/hub/workspace'), label: 'Tambahkan usaha', title: 'Daftarkan usaha Anda', detail: 'Isi nama usaha sebelum memilih paket.',
    }
    return { href: systems, label: 'Periksa akses', title: 'Belum bisa membuka aplikasi?', detail: 'Periksa akun yang Anda gunakan atau hubungi bantuan.' }
  }
  const action = nextAction()
  const statusSummary = multiple
    ? { label: 'Perlu verifikasi', tone: styles.status_awaiting_payment }
    : paidWorkspace?.activation === 'active'
      ? { label: 'Aktif', tone: styles.status_active }
      : paidWorkspace?.activation === 'pending'
        ? { label: 'Menunggu aktivasi', tone: styles.status_trial }
        : unpaid
          ? { label: 'Belum dibayar', tone: styles.status_awaiting_payment }
          : ready
            ? { label: 'Belum aktif', tone: '' }
            : canCreate
              ? { label: 'Belum terdaftar', tone: '' }
              : { label: 'Perlu pemeriksaan', tone: '' }
  const recentInvoices = paidWorkspace?.invoices.slice(0, 5) ?? []
  const activePlanId = paidWorkspace?.activation === 'active'
    ? (paidWorkspace.subscription?.planId ?? null)
    : null
  const pendingPlanId = paidWorkspace?.activation === 'pending'
    ? (paidWorkspace.subscription?.planId ?? paidWorkspace.invoices.find((inv) => inv.status === 'paid')?.planId ?? null)
    : null
  const planContext: StockPlanContext | null = !multiple && paidWorkspace
    ? {
        companyId: paidWorkspace.companyId,
        companyName: paidWorkspace.companyName,
        activation: paidWorkspace.activation,
        currentPlanId: paidWorkspace.subscription?.planId ?? paidWorkspace.invoices.find((inv) => inv.status === 'paid')?.planId ?? null,
        expiresAt: paidWorkspace.subscription?.expiresAt ?? null,
        scheduledPlanId: paidWorkspace.subscription?.scheduledPlanId ?? null,
        activeSeatsUsed: typeof paidWorkspace.activeSeatsUsed === 'number' ? paidWorkspace.activeSeatsUsed : null,
        hasOpenInvoice: Boolean(unpaid),
      }
    : null
  const navCurrent = view === 'products' ? 'store' : view
  const productsHref = href('/hub/account?view=products')
  const billingHref = href('/hub/account?view=billing')
  const launchWorkspace =
    autoLaunchStock && view === 'systems' && billing?.status === 'ready' && billing.workspaces.length === 1
      ? billing.workspaces[0]
      : null
  const launchMembership = launchWorkspace?.accessProtocol === 'membership'
  const canAutoLaunchStock = Boolean(
    launchWorkspace &&
    launchWorkspace.activation === 'active' &&
    (!launchMembership || STOCK_MEMBERSHIP_RUNTIME_ENABLED),
  )
  if (canAutoLaunchStock && launchWorkspace) {
    const entryPath = launchMembership ? '/api/auth/stock-membership/selection/start' : '/api/auth/e1/start'
    return (
      <AutoStockLaunch
        fullScreen
        action={`${STOCK_E1_APP_ORIGIN}${entryPath}`}
        companyId={launchWorkspace.companyId}
        reservationId={launchWorkspace.reservationId}
        commandId={randomUUID()}
        companyName={launchWorkspace.companyName}
        buttonClassName={styles.primaryButton}
        hubHref={systems}
      />
    )
  }
  return <div className={styles.hubShell}>
    <a className={styles.skipLink} href="#hub-main">Lewati ke konten utama</a>
    <HubNavigation workspaceName={ready ? title : 'Usaha saya'} workspaceHref={systems} label="Customer Hub" home={href('/hub/account')} items={items} current={navCurrent} footer={<div><div className={styles.sidebarAccount}><span className={styles.avatar}>{initials}</span><span><strong>{account.name || 'Akun Webzoka'}</strong><small>{account.email}</small></span></div><form action={logoutHubAccount}><button className={styles.logoutButton} type="submit"><LogOut aria-hidden="true" />Keluar</button></form></div>} />
    <header className={styles.topbar}><p>Customer Hub <strong>{items.find(item => item.id === navCurrent)?.label}</strong></p><span className={styles.avatar}>{initials}</span></header>
    <main className={styles.hubMain} id="hub-main" tabIndex={-1}><div className={styles.contentWrap}>
      {view === 'home' ? (
        <header className={styles.consoleHeader}>
          <div className={styles.consoleHeaderMain}>
            <div className={styles.consoleTitleRow}>
              <h1>{ready && !multiple ? title : account.name ? account.name : 'Customer Hub'}</h1>
              <span className={`${styles.statusPill} ${statusSummary.tone}`}>{statusSummary.label}</span>
            </div>
            <p className={styles.consoleMeta}>
              <span className={styles.consoleMetaItem}><BadgeCheck aria-hidden="true" />Email terverifikasi</span>
              {ready && !multiple && <span className={styles.consoleMetaItem}><Check aria-hidden="true" />Pemilik usaha</span>}
              {account.email ? <span className={styles.consoleMetaEmail}>{account.email}</span> : null}
            </p>
          </div>
          <div className={styles.consoleHeaderAction}>
            <a className={styles.primaryButton} href={action.href}>{action.label}<ArrowRight aria-hidden="true" /></a>
          </div>
        </header>
      ) : (
        <header className={styles.pageHeading}>
          <p className={styles.eyebrow}>{view === 'systems' ? 'Akses' : view === 'products' ? 'Katalog' : view === 'billing' ? 'Langganan' : 'Bantuan'}</p>
          <h1>{view === 'systems' ? 'Aplikasi Saya' : view === 'products' ? 'Produk & Paket' : view === 'billing' ? 'Tagihan dan langganan' : 'Bantuan'}</h1>
          <p>{view === 'systems' ? 'Buka aplikasi atau periksa status aktivasi.' : view === 'products' ? 'Lihat paket yang aktif saat ini dan pilihan produk Webzoka.' : view === 'billing' ? 'Informasi paket dan transaksi yang tersedia untuk akun Anda.' : 'Untuk kendala akses sistem, akun, atau langganan Webzoka Anda.'}</p>
        </header>
      )}
      {view === 'home' && (account.googleLinkAllowed || canLinkGoogle(account.email)) && (
        <section className={styles.consolePanel} style={{ marginBottom: 18 }} aria-labelledby="google-link-title">
          <div className={styles.consolePanelHead}>
            <h2 id="google-link-title">Masuk dengan Google</h2>
          </div>
          <div className={styles.consolePanelBody}>
            {account.googleLinked ? <p className={styles.muted}>Akun Google sudah tertaut.</p> : (
              <form method="post" action={GOOGLE_SOCIAL_PATH + '/link'}>
                <p className={styles.muted}>Pilih akun Google yang ingin Anda gunakan untuk masuk ke akun Webzoka ini.</p>
                <input type="hidden" name="next" value="/hub/account" />
                <button className={styles.secondaryButton} type="submit">Hubungkan akun Google</button>
              </form>
            )}
            {googleLinkFailed && !account.googleLinked && <p role="alert" className={styles.muted}>Google belum tertaut. Coba lagi.</p>}
          </div>
        </section>
      )}
      {view === 'home' && (
        <div className={styles.consoleGrid}>
          <div className={styles.consolePrimary}>
            <section className={styles.consolePanel} aria-labelledby="console-apps-title">
              <div className={styles.consolePanelHead}>
                <h2 id="console-apps-title">Aplikasi &amp; Usaha</h2>
                <a className={styles.consoleHeadLink} href={systems}>Lihat detail</a>
              </div>
              <div className={styles.consoleList}>
                <div className={styles.consoleRow}>
                  <div className={styles.consoleRowIdentity}>
                    <span className={styles.systemMark}><Building2 aria-hidden="true" /></span>
                    <div className={styles.consoleRowText}>
                      <strong>{ready && !multiple ? 'Webzoka Business' : homeTitle}</strong>
                      <small>{ready && !multiple ? `${title} · ${homeDescription}` : homeDescription}</small>
                    </div>
                  </div>
                  <div className={styles.consoleRowEnd}>
                    <span className={`${styles.statusPill} ${statusSummary.tone}`}>{statusSummary.label}</span>
                  </div>
                </div>
                <div className={styles.consoleRow}>
                  <div className={styles.consoleRowIdentity}>
                    <span className={styles.systemMark}><Store aria-hidden="true" /></span>
                    <div className={styles.consoleRowText}>
                      <strong>Produk Webzoka lainnya</strong>
                      <small>{lms && lms !== 'unavailable' ? 'Status akses Webzoka LMS tersedia di Aplikasi Saya.' : 'Jelajahi katalog layanan Webzoka sesuai kebutuhan bisnis.'}</small>
                    </div>
                  </div>
                  <div className={styles.consoleRowEnd}>
                    <a className={styles.textLink} href={productsHref}>Jelajahi produk<ArrowRight aria-hidden="true" /></a>
                  </div>
                </div>
              </div>
            </section>

            <section className={styles.consolePanel} aria-labelledby="console-invoices-title">
              <div className={styles.consolePanelHead}>
                <h2 id="console-invoices-title">Tagihan Terbaru</h2>
                <a className={styles.consoleHeadLink} href={href('/hub/account?view=billing')}>Semua tagihan</a>
              </div>
              {recentInvoices.length > 0 ? (
                <div className={styles.consoleList}>
                  {recentInvoices.map((inv, idx) => (
                    <div className={styles.consoleInvoiceRow} key={typeof inv.id === 'string' && inv.id ? inv.id : `inv-${idx}`}>
                      <div className={styles.consoleInvoiceMain}>
                        <strong>{formatDateSafe(inv.paidAt ?? inv.createdAt)}</strong>
                        <small>{typeof inv.id === 'string' && inv.id ? `INV-${inv.id.slice(0, 8).toUpperCase()}` : 'Transaksi langganan'}</small>
                      </div>
                      <span className={`${styles.statusPill} ${invoiceStatusTone(inv.status)}`}>{INVOICE_STATUS_LABEL[inv.status] ?? inv.status}</span>
                      <span className={styles.consoleAmount}>{formatRupiahSafe(inv.amount)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.consoleEmptyRow}>
                  <ReceiptText aria-hidden="true" />
                  <span>{paidWorkspace ? 'Belum ada transaksi untuk usaha ini.' : 'Riwayat tagihan tampil setelah usaha dan paket terhubung.'}</span>
                </div>
              )}
            </section>
          </div>

          <aside className={styles.consoleRail} aria-label="Ringkasan dan langkah berikutnya">
            <section className={`${styles.consolePanel} ${styles.consoleCallout}`}>
              <p className={styles.consoleKicker}>Langkah berikutnya</p>
              <h3>{action.title}</h3>
              <p>{action.detail}</p>
              <a className={styles.textLink} href={action.href}>{action.label}<ArrowRight aria-hidden="true" /></a>
            </section>

            <section className={styles.consolePanel} aria-labelledby="console-summary-title">
              <div className={styles.consolePanelHead}>
                <h2 id="console-summary-title">Ringkasan Akun</h2>
              </div>
              <dl className={styles.consoleKv}>
                <div>
                  <dt>Usaha</dt>
                  <dd>{ready && !multiple ? title : multiple ? 'Perlu verifikasi' : 'Belum terdaftar'}</dd>
                </div>
                <div>
                  <dt>Peran</dt>
                  <dd>{ready && !multiple ? 'Pemilik usaha' : 'Akun pelanggan'}</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{statusSummary.label}</dd>
                </div>
                {paidWorkspace?.subscription?.expiresAt ? (
                  <div>
                    <dt>Berlaku hingga</dt>
                    <dd>{formatDateSafe(paidWorkspace.subscription.expiresAt)}</dd>
                  </div>
                ) : null}
                {paidWorkspace?.activation === 'active' && paidWorkspace.subscription?.scheduledPlanId === STOCK_BASIC_PLAN_ID ? (
                  <div>
                    <dt>Jadwal paket</dt>
                    <dd>Turun ke Basic</dd>
                  </div>
                ) : null}
              </dl>
            </section>

            <section className={styles.consolePanel} aria-labelledby="console-help-title">
              <div className={styles.consolePanelHead}>
                <h2 id="console-help-title">Bantuan</h2>
              </div>
              <div className={styles.consoleHelpLinks}>
                <a href={help}><MessageCircle aria-hidden="true" /><span>Hubungi tim Webzoka</span><ArrowRight aria-hidden="true" /></a>
                <Link href={href('/hub/faq')} prefetch={false}><HelpCircle aria-hidden="true" /><span>FAQ Webzoka</span><ArrowRight aria-hidden="true" /></Link>
              </div>
            </section>
          </aside>
        </div>
      )}
      {view === 'products' && (
        <StockCatalogContent
          embedded
          quote={storeQuote}
          activePlanId={activePlanId}
          pendingPlanId={pendingPlanId}
          planContext={planContext}
          planChangeNotice={planChangeNotice}
          systemsHref={systems}
          billingHref={billingHref}
        />
      )}
      {view === 'systems' && lms && (
        <section className={styles.workspaceCard} aria-label="Akses LMS">
          <h2>Webzoka LMS</h2>
          {lms === 'expired' ? <>
            <p><strong>Langganan Berakhir</strong></p>
            <p className={styles.muted}>Hubungi tim Webzoka lewat WhatsApp untuk memperpanjang akses LMS.</p>
            <a className={styles.primaryButton} href="https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20ingin%20memperpanjang%20langganan%20LMS." target="_blank" rel="noopener noreferrer">Perpanjang<span className={styles.srOnly}> lewat WhatsApp, membuka tab baru</span></a>
          </> : lms === 'unavailable' ? <p role="status">Akses LMS belum dapat diperiksa. Muat ulang halaman ini.</p> :
            <form method="post" action={lms === 'pilot' ? '/api/lms/pilot' : 'https://lms.webzoka.com/api/auth/owner/start'}>
              <input type="hidden" name="binding" value={lms} />
              <button className={styles.primaryButton} type="submit">Buka LMS</button>
            </form>}
        </section>
      )}
      {view === 'systems' && (billing?.status === 'ready' && billing.workspaces.length > 0 ? <StockBillingPanel canonical={canonical} billing={billing} systemsOnly autoLaunch={autoLaunchStock} /> : lms ? null : <section className={`${styles.honestEmptyState} ${styles.inventoryState}`}><LayoutGrid aria-hidden="true" /><div><h2>{systemsAccessReady ? 'Belum ada aplikasi aktif untuk akun ini.' : 'Daftar aplikasi belum tersedia'}</h2><p>{systemsAccessReady ? workspaceDescription : 'Muat ulang halaman atau hubungi bantuan jika aplikasi belum muncul.'}</p></div><Link className={styles.primaryButton} href={href('/hub/store')}>Jelajahi produk</Link><a className={styles.textLink} href={help}>Bantuan aktivasi</a></section>)}
      {view === 'billing' && pilot && <section className={styles.workspaceCard}>
        <h2>LMS {pilot.plan.name} · Rp{pilot.plan.price.toLocaleString('id-ID')}</h2>
        <p className={styles.muted}>Pembayaran dalam tahap uji coba. Setelah berhasil, buka LMS dari Aplikasi Saya selama masa akses uji.</p>
        {pilot.paid ? <strong>Pembayaran uji coba berhasil.</strong> :
          <form method="post" action="/api/lms/checkout" className={styles.buttonRow}>
            <input type="hidden" name="plan" value={pilot.plan.id} />
            <button type="submit" className={styles.primaryButton}>{pilot.pending ? 'Lanjutkan pembayaran' : 'Uji pembayaran LMS'}</button>
          </form>}
      </section>}
      {view === 'billing' && planChangeNotice === 'cancelled' && (
        <p className={styles.inlineNotice} role="status">
          Jadwal turun paket dibatalkan. Langganan Anda tetap menggunakan paket Pro.
        </p>
      )}
      {view === 'billing' && (billing?.status === 'ready' ? <StockBillingPanel canonical={canonical} billing={billing} /> : <><section className={styles.workspaceCard}><div className={styles.workspaceHeading}><span className={styles.systemMark}><ReceiptText aria-hidden="true" /></span><h2>Akses tagihan belum tersedia</h2></div><p className={styles.muted}>Pastikan Anda masuk dengan akun pemilik usaha. Jika Anda sudah menggunakan akun tersebut, coba lagi nanti.</p><div className={styles.buttonRow}><Link className={styles.primaryButton} href={href('/hub/store#stock-packages')}>Lihat paket Webzoka Business</Link><a className={styles.secondaryButton} href={help}>Bantuan akses tagihan</a></div></section><section className={styles.sectionBlock}><h2>Riwayat tagihan</h2><div className={styles.inlineNotice}><ReceiptText aria-hidden="true" /><span>Riwayat belum dapat ditampilkan untuk akun ini. Hubungi bantuan bila Anda memerlukan pemeriksaan.</span></div></section></>)}
      {view === 'support' && <>
        <section className={styles.supportGrid}>
          <article className={styles.supportPrimary}>
            <h2>Bantuan melalui WhatsApp</h2>
            <p>Sertakan nama usaha, aplikasi yang Anda gunakan, dan kendala yang Anda alami.</p>
            <a className={styles.secondaryButton} href="https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20membutuhkan%20bantuan%20Customer%20Hub." target="_blank" rel="noopener noreferrer">Buka WhatsApp<span className={styles.srOnly}>, membuka tab baru</span></a>
          </article>
          <article className={styles.workspaceCard}>
            <h2>Informasi akun</h2>
            <dl><dt>Email akun</dt><dd>{account.email}</dd></dl>
            <a className={styles.textLink} href={systems}>Lihat akses aplikasi</a>
            <p>Jangan membagikan kata sandi atau kode verifikasi melalui percakapan.</p>
          </article>
        </section>
        <section className={styles.sectionBlock}>
          <h2>Pertanyaan umum</h2>
          <h3>Apakah menambahkan usaha memulai langganan?</h3>
          <p>Tidak. Anda dapat memilih paket secara terpisah.</p>
          <h3>Bagaimana jika aplikasi saya belum muncul?</h3>
          <p>Gunakan email pemilik usaha yang digunakan saat membeli paket.</p>
        </section>
      </>}
      {view !== 'home' && <p className={styles.guideNote}><Link className={styles.textLink} href={href('/hub/faq')}>FAQ Webzoka</Link></p>}
    </div></main>
  </div>
}
