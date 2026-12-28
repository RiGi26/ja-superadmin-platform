import Image from 'next/image'
import Link from 'next/link'
import type { StockBillingWorkspace } from '@/lib/stock-self-payment'
import { createCheckoutStockWorkspace, prepareStockWorkspace, prepareStockMembership, submitStockPayment } from './actions'
import { ACTIVE_STOCK_ORIGIN } from '@/lib/stock-active-protocol'
import type { StockWorkspaceChoice } from '@/lib/stock-membership-protocol'
import { stockCheckoutPath, STOCK_BASIC_PLAN_ID, STOCK_PRO_PLAN_ID } from '@/lib/stock-purchase-policy'
import styles from './checkout.module.css'
import { StockActivationStatus } from '../../_components/StockActivationStatus'

type Plan = { id: string; tierDisplayName: string; priceMonthly: number; features: readonly string[] }
const money = (amount: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(amount)
const errors: Record<string, string> = {
  closed: 'Pembelian paket ini belum dibuka. Hubungi tim Webzoka untuk informasi aktivasi.',
  denied: 'Kami belum dapat memverifikasi Anda sebagai pemilik usaha. Tidak ada pembayaran yang dimulai.',
  preparation_required: 'Hubungkan usaha Anda dengan Webzoka Business sebelum membayar.',
  pending: 'Tagihan masih terbuka atau mungkin sudah dibuat. Periksa halaman Tagihan sebelum membuat tagihan baru.',
  renewal_not_due: 'Untuk turun dari Pro ke Basic, jadwalkan perubahan di halaman Produk tanpa biaya hari ini.',
  renewal_seats: 'Di Webzoka Business, buka Tim & Akses lalu sesuaikan jumlah karyawan dan undangan agar maksimal 1 akun aktif untuk paket Basic.',
  unavailable: 'Pembayaran belum dapat dilanjutkan. Periksa status terbaru atau hubungi bantuan.',
  workspace_denied: 'Usaha belum dapat ditambahkan. Masuk dengan akun Webzoka yang sudah diverifikasi dan periksa nama usaha.',
  workspace_unconfirmed: 'Kami belum dapat memastikan usaha Anda sudah terdaftar. Kirim ulang nama usaha yang sama dari halaman ini untuk memeriksa hasilnya.',
  workspace_reserved: 'Usaha sudah terdaftar. Lanjutkan dengan menghubungkan Webzoka Business.',
}

export function StockCheckoutView({ plan, salesEnabled, sandbox = false, accessReady, workspaces, selected, result,
  preparationRequired = false, membershipPreparation = null, membershipPreparationEnabled = true, workspaceCreation = null }: {
  plan: Plan | null; salesEnabled: boolean; accessReady: boolean; workspaces: StockBillingWorkspace[];
  selected: StockBillingWorkspace | null; result: string | null;
  sandbox?: boolean;
  preparationRequired?: boolean; membershipPreparation?: StockWorkspaceChoice | null; membershipPreparationEnabled?: boolean;
  workspaceCreation?: { href: string; commandId: string | null } | null;
}) {
  const isImmediateUpgrade = Boolean(
    selected?.activation === 'active' &&
    selected.hasPaidContract &&
    selected.subscription?.planId === STOCK_BASIC_PLAN_ID &&
    plan?.id === STOCK_PRO_PLAN_ID,
  )
  const paid = selected?.activation === 'pending' || (selected?.activation === 'active' && !isImmediateUpgrade)
  const tierRenewal = Boolean(selected?.hasPaidContract && selected.subscription && plan && selected.subscription.planId !== plan.id && !isImmediateUpgrade)
  const paidInvoice = selected?.invoices.find(invoice => invoice.status === 'paid')
  const renewing = selected && plan && selected.subscription?.planId === plan.id && (selected.hasPaidContract || selected.invoices.some(invoice => invoice.planId === plan.id && ['unpaid', 'awaiting_payment'].includes(invoice.status)))
  const available = salesEnabled || renewing
  const canPay = available && accessReady && selected?.stockTenantId && !paid && !preparationRequired

  const step1Done = workspaces.length > 0
  const step2Done = Boolean(selected?.stockTenantId && !preparationRequired)
  const step3Done = selected?.activation === 'active' && !isImmediateUpgrade
  const activeStep = !step1Done ? 1 : !step2Done ? 2 : 3

  const stepClass = (num: 1 | 2 | 3) => {
    const done = num === 1 ? step1Done : num === 2 ? step2Done : step3Done
    if (done) return `${styles.step} ${styles.stepDone}`
    if (num === activeStep) return `${styles.step} ${styles.stepCurrent}`
    return styles.step
  }

  return <main className={styles.page} lang="id"><div className={styles.container}>
    <nav className={styles.nav} aria-label="Customer Hub">
      <Link href="/hub/account" className={styles.brand} aria-label="Beranda Customer Hub">
        <Image src="/webzoka-v2.png" alt="Webzoka" width={111} height={24} priority unoptimized />
        <span translate="no">Hub</span>
      </Link>
      <a href="/hub/account?view=billing">Tagihan dan langganan</a>
    </nav>
    <header className={styles.heading}>
      <h1>{isImmediateUpgrade ? 'Upgrade ke Webzoka Business Pro' : 'Langganan Webzoka Business'}</h1>
      <p>{isImmediateUpgrade ? 'Fitur Pro aktif langsung setelah pembayaran. Sisa masa aktif Basic Anda tetap ditambahkan.' : 'Ikuti tiga langkah singkat di bawah sampai pembayaran selesai.'}</p>
    </header>
    {sandbox && <p className={styles.trialNotice} role="status">Tahap uji coba pembayaran. Tidak ada biaya yang ditagihkan.</p>}
    {!plan ? <section className={styles.panel}>
      <h2>Pilih paket Webzoka Business</h2>
      <p>Pilih Basic atau Pro melalui halaman Produk untuk melanjutkan.</p>
      <a className={styles.primary} href="/hub/account?view=products">Lihat paket</a>
    </section> : <>
      <ol className={styles.stepper} aria-label="Tahapan berlangganan">
        <li className={stepClass(1)} aria-current={!step1Done && activeStep === 1 ? 'step' : undefined}>
          <span className={styles.stepNum} aria-hidden="true">1</span>
          <span className={styles.stepText}><strong>Daftar usaha</strong><small>{step1Done ? 'Selesai' : 'Nama usaha Anda'}</small></span>
        </li>
        <li className={stepClass(2)} aria-current={!step2Done && activeStep === 2 ? 'step' : undefined}>
          <span className={styles.stepNum} aria-hidden="true">2</span>
          <span className={styles.stepText}><strong>Siapkan akses</strong><small>{step2Done ? 'Terhubung' : 'Satu kali saja'}</small></span>
        </li>
        <li className={stepClass(3)} aria-current={!step3Done && activeStep === 3 ? 'step' : undefined}>
          <span className={styles.stepNum} aria-hidden="true">3</span>
          <span className={styles.stepText}><strong>Bayar &amp; aktifkan</strong><small>{step3Done ? 'Aktif' : 'Masa berlaku 30 menit'}</small></span>
        </li>
      </ol>
      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="business-title">
          <h2 id="business-title">{!step1Done ? 'Daftarkan usaha Anda' : !step2Done ? 'Siapkan koneksi Webzoka Business' : 'Usaha Anda'}</h2>
          {result && errors[result] && <p className={`${styles.notice} ${styles.noticeWarn}`} role="alert">{errors[result]}</p>}
          {result === 'renewal_seats' && selected?.activation === 'suspended' && workspaces.length === 1 &&
            <a className={styles.secondary} referrerPolicy="no-referrer" href={ACTIVE_STOCK_ORIGIN + '/perpanjangan/tim?company=' + selected.companyId}>Sesuaikan akses di Webzoka Business</a>}
          {!salesEnabled && !renewing && <p className={`${styles.notice} ${styles.noticeWarn}`} role="status">Pembelian mandiri paket baru belum dibuka. Pilihan harga ini belum dapat dibayar.</p>}
          {!accessReady ? <p>Akses usaha belum dapat diperiksa. Muat ulang halaman atau hubungi bantuan.</p> : workspaceCreation?.commandId ? <>
            <span className={styles.stepLead}>Langkah 1 dari 3</span>
            <p id="workspace-name-help">Masukkan nama usaha Anda. Langkah ini belum memulai langganan atau menimbulkan tagihan.</p>
            <form className={styles.selector} action={createCheckoutStockWorkspace}>
              <input type="hidden" name="plan" value={plan.id} />
              <input type="hidden" name="creation" value={workspaceCreation.commandId} />
              <label htmlFor="workspace-name">Nama usaha</label>
              <input id="workspace-name" name="companyName" autoComplete="organization" minLength={2} maxLength={100} required aria-describedby="workspace-name-help" />
              <button className={styles.primary}>Tambahkan usaha</button>
            </form>
            <Link className={styles.secondary} href={stockCheckoutPath(plan.id)}>Kembali ke ringkasan</Link>
          </> : workspaces.length > 1 ? <p role="status">Hubungi bantuan untuk memeriksa kepemilikan usaha.</p> : workspaces.length === 0 ? <>
            <span className={styles.stepLead}>Langkah 1 dari 3</span>
            <p>Tambahkan nama usaha untuk menghubungkan Webzoka Business. Langkah ini tidak menimbulkan tagihan.</p>
            {workspaceCreation ? <Link className={styles.primary} href={workspaceCreation.href}>Tambahkan usaha</Link>
              : <form action={prepareStockWorkspace}><input type="hidden" name="plan" value={plan.id} /><button className={styles.primary}>Tambahkan usaha</button></form>}
            <p className={styles.muted}>Kepemilikan usaha yang sudah ada memerlukan pemeriksaan terpisah.</p>
          </> : <>
            {selected && <><p className={styles.business}>{selected.companyName}</p>
              {selected.activation === 'pending' && paidInvoice && <StockActivationStatus invoiceId={paidInvoice.id} className={styles.secondary} />}
              {paid ? <div className={styles.notice} role="status"><h3>{selected.activation === 'active' ? 'Webzoka Business sudah aktif' : 'Pembayaran berhasil'}</h3><p>{selected.activation === 'active' ? 'Buka Webzoka Business dari Aplikasi Saya. Untuk ubah paket, buka halaman Produk di Customer Hub.' : 'Kami sedang mengaktifkan Webzoka Business. Anda tidak perlu membayar lagi.'}</p><a className={styles.secondary} href="/hub/account?view=products">Kelola paket di Produk</a></div>
              : preparationRequired ? <>
                <span className={styles.stepLead}>Langkah 2 dari 3</span>
                <p>Hubungkan usaha ini ke Webzoka Business sebelum membuat tagihan. Anda hanya perlu melakukan langkah ini satu kali sebelum pembayaran pertama.</p>
                {!membershipPreparationEnabled ? <p role="status">Webzoka Business belum dapat dihubungkan ke usaha ini.</p>
                  : membershipPreparation ? <form method="post" action={ACTIVE_STOCK_ORIGIN + '/api/auth/stock-membership/start'}>
                  <input type="hidden" name="commandId" value={membershipPreparation.commandId} />
                  <input type="hidden" name="companyId" value={membershipPreparation.companyId} />
                  <input type="hidden" name="reservationId" value={membershipPreparation.instanceId} />
                  <button className={styles.primary}>Hubungkan Webzoka Business</button>
                </form> : <form action={prepareStockMembership}><input type="hidden" name="plan" value={plan.id} />
                  <input type="hidden" name="company" value={selected.companyId} /><button className={styles.primary}>Siapkan koneksi &amp; lanjutkan</button>
                </form>}
              </>
              : !selected.stockTenantId ? <>
                <span className={styles.stepLead}>Langkah 2 dari 3</span>
                <p>Konfirmasi akun Webzoka Business sebelum membayar. Tidak ada biaya yang ditagihkan pada langkah ini.</p>
                <form action={prepareStockWorkspace}><input type="hidden" name="plan" value={plan.id} /><input type="hidden" name="company" value={selected.companyId} /><button className={styles.primary}>Lanjutkan ke Webzoka Business</button></form>
              </>
              : <>
                <span className={styles.stepLead}>Langkah 3 dari 3</span>
                <p>{isImmediateUpgrade ? 'Paket Anda langsung naik ke Pro setelah pembayaran terverifikasi, dan masa aktif ditambah 1 bulan dari akhir periode Basic saat ini.' : tierRenewal ? 'Paket baru berlaku setelah pembayaran perpanjangan terverifikasi.' : 'Akses Webzoka Business aktif otomatis setelah pembayaran terverifikasi. Metode pembayaran dipilih di halaman berikutnya.'}</p>
                <form action={submitStockPayment}><input type="hidden" name="plan" value={plan.id} /><input type="hidden" name="company" value={selected.companyId} /><button className={styles.primary} disabled={!canPay}>{isImmediateUpgrade ? 'Lanjutkan Upgrade ke Pro' : 'Lanjutkan ke pembayaran'}</button></form>
              </>}
            </>}
          </>}
          <a className={styles.help} href="https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20membutuhkan%20bantuan%20pembayaran%20Webzoka%20Business." target="_blank" rel="noopener noreferrer">Hubungi bantuan Webzoka</a>
        </section>
        <aside className={styles.summary} aria-labelledby="order-title">
          <h2 id="order-title">Ringkasan paket</h2>
          <p className={styles.package}>Webzoka Business {plan.tierDisplayName}</p>
          <p className={styles.price}>{money(plan.priceMonthly)}<span>per bulan</span></p>
          <ul>{plan.features.map(feature => <li key={feature}>{feature}</li>)}</ul>
          <dl className={styles.total}><dt>Total pembayaran bulanan</dt><dd>{money(plan.priceMonthly)}</dd></dl>
          <p className={styles.muted}>Pembayaran dilakukan setiap bulan tanpa debit otomatis. Langganan dimulai setelah pembayaran terverifikasi.</p>
        </aside>
      </div>
    </>}
  </div></main>
}
