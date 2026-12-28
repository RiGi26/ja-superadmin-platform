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
  preparation_required: 'Hubungkan Webzoka Business dengan usaha Anda sebelum membayar.',
  pending: 'Tagihan mungkin sudah dibuat. Periksa Tagihan sebelum memulai pembayaran lain.',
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
  return <main className={styles.page} lang="id"><div className={styles.container}>
    <nav className={styles.nav} aria-label="Customer Hub"><Link href="/hub/account" className={styles.brand}>webzoka</Link><a href="/hub/account?view=billing">Tagihan dan langganan</a></nav>
    <header className={styles.heading}><h1>{isImmediateUpgrade ? 'Upgrade ke Webzoka Business Pro' : 'Paket Webzoka Business untuk usaha Anda'}</h1><p>{isImmediateUpgrade ? 'Fitur Pro aktif langsung setelah pembayaran. Sisa masa aktif Basic Anda tetap ditambahkan.' : 'Pastikan nama usaha dan paket sudah benar.'}</p></header>
    {sandbox && <p className={styles.notice} role="status">Tahap uji coba pembayaran. Tidak ada biaya yang ditagihkan.</p>}
    {!plan ? <section className={styles.panel}><h2>Pilih paket Webzoka Business</h2><p>Pilih Basic atau Pro melalui halaman Produk untuk melanjutkan.</p><Link className={styles.primary} href="/hub/account?view=products">Lihat paket</Link></section> : <div className={styles.grid}>
      <section className={styles.panel} aria-labelledby="business-title"><h2 id="business-title">Usaha Anda</h2>
        {result && errors[result] && <p className={styles.notice} role="alert">{errors[result]}</p>}
        {result === 'renewal_seats' && selected?.activation === 'suspended' && workspaces.length === 1 &&
          <a className={styles.secondary} referrerPolicy="no-referrer" href={ACTIVE_STOCK_ORIGIN + '/perpanjangan/tim?company=' + selected.companyId}>Sesuaikan akses di Webzoka Business</a>}
        {!salesEnabled && !renewing && <p className={styles.notice} role="status">Pembelian mandiri paket baru belum dibuka. Pilihan harga ini belum dapat dibayar.</p>}
        {!accessReady ? <p>Akses usaha belum dapat diperiksa. Muat ulang halaman atau hubungi bantuan.</p> : workspaceCreation?.commandId ? <>
          <p id="workspace-name-help">Masukkan nama usaha Anda. Langganan belum dimulai.</p>
          <form className={styles.selector} action={createCheckoutStockWorkspace}>
            <input type="hidden" name="plan" value={plan.id} />
            <input type="hidden" name="creation" value={workspaceCreation.commandId} />
            <label htmlFor="workspace-name">Nama usaha</label>
            <input id="workspace-name" name="companyName" autoComplete="organization" minLength={2} maxLength={100} required aria-describedby="workspace-name-help" />
            <button className={styles.primary}>Tambahkan usaha</button>
          </form>
          <Link className={styles.secondary} href={stockCheckoutPath(plan.id)}>Kembali ke paket</Link>
        </> : workspaces.length > 1 ? <p role="status">Hubungi bantuan untuk memeriksa kepemilikan usaha.</p> : workspaces.length === 0 ? <>
          <p>Tambahkan usaha untuk menghubungkan Webzoka Business. Langkah ini tidak menimbulkan tagihan.</p>
          {workspaceCreation ? <Link className={styles.primary} href={workspaceCreation.href}>Tambahkan usaha</Link>
            : <form action={prepareStockWorkspace}><input type="hidden" name="plan" value={plan.id} /><button className={styles.primary}>Tambahkan usaha</button></form>}
          <p className={styles.muted}>Kepemilikan usaha yang sudah ada memerlukan pemeriksaan terpisah.</p>
        </> : <>
          {selected && <><p className={styles.business}>{selected.companyName}</p>
            {selected.activation === 'pending' && paidInvoice && <StockActivationStatus invoiceId={paidInvoice.id} className={styles.secondary} />}
            {paid ? <div className={styles.notice} role="status"><h3>{selected.activation === 'active' ? 'Webzoka Business sudah aktif' : 'Pembayaran berhasil'}</h3><p>{selected.activation === 'active' ? 'Buka Webzoka Business dari Aplikasi Saya. Untuk ubah paket, buka halaman Produk di Customer Hub.' : 'Kami sedang mengaktifkan Webzoka Business. Anda tidak perlu membayar lagi.'}</p><a className={styles.secondary} href="/hub/account?view=products">Kelola paket di Produk</a></div>
            : preparationRequired ? <><p>Hubungkan usaha Anda ke Webzoka Business sebelum membuat tagihan.</p>
              {!membershipPreparationEnabled ? <p role="status">Webzoka Business belum dapat dihubungkan ke usaha ini.</p>
                : membershipPreparation ? <form method="post" action={ACTIVE_STOCK_ORIGIN + '/api/auth/stock-membership/start'}>
                <input type="hidden" name="commandId" value={membershipPreparation.commandId} />
                <input type="hidden" name="companyId" value={membershipPreparation.companyId} />
                <input type="hidden" name="reservationId" value={membershipPreparation.instanceId} />
                <button className={styles.primary}>Hubungkan Webzoka Business</button>
              </form> : <form action={prepareStockMembership}><input type="hidden" name="plan" value={plan.id} />
                <input type="hidden" name="company" value={selected.companyId} /><button className={styles.primary}>Verifikasi akses Webzoka Business</button>
              </form>}
            </>
            : !selected.stockTenantId ? <><p>Hubungkan akun Webzoka Business sebelum membayar.</p><form action={prepareStockWorkspace}><input type="hidden" name="plan" value={plan.id} /><input type="hidden" name="company" value={selected.companyId} /><button className={styles.primary}>Lanjutkan ke Webzoka Business</button></form></>
            : <><p>{isImmediateUpgrade ? 'Paket Anda langsung naik ke Pro setelah pembayaran terverifikasi, dan masa aktif ditambah 1 bulan dari akhir periode Basic saat ini.' : tierRenewal ? 'Paket baru berlaku setelah pembayaran perpanjangan terverifikasi.' : 'Webzoka Business akan diaktifkan setelah pembayaran terverifikasi.'}</p><form action={submitStockPayment}><input type="hidden" name="plan" value={plan.id} /><input type="hidden" name="company" value={selected.companyId} /><button className={styles.primary} disabled={!canPay}>{isImmediateUpgrade ? 'Lanjutkan Upgrade ke Pro' : 'Lanjutkan ke pembayaran'}</button></form></>}
          </>}
        </>}
        <a className={styles.help} href="https://wa.me/6281296917963?text=Halo%20Webzoka%2C%20saya%20membutuhkan%20bantuan%20pembayaran%20Webzoka%20Business." target="_blank" rel="noopener noreferrer">Hubungi bantuan Webzoka</a>
      </section>
      <aside className={styles.summary} aria-labelledby="order-title"><h2 id="order-title">Ringkasan paket</h2><p className={styles.package}>Webzoka Business {plan.tierDisplayName}</p><p className={styles.price}>{money(plan.priceMonthly)}<span>per bulan</span></p><ul>{plan.features.map(feature => <li key={feature}>{feature}</li>)}</ul><dl className={styles.total}><dt>Total pembayaran bulanan</dt><dd>{money(plan.priceMonthly)}</dd></dl><p className={styles.muted}>Pembayaran dilakukan setiap bulan tanpa debit otomatis. Langganan dimulai setelah pembayaran terverifikasi.</p></aside>
    </div>}
  </div></main>
}
