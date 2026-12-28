'use client'

import { useActionState, useEffect } from 'react'
import { createHubWorkspace } from './actions'
import type { HubE1State } from '@/lib/hub-e1-workspace'
import styles from './workspace.module.css'

const messages: Record<HubE1State['status'], [string, string]> = {
  new: ['Nama usaha', 'Gunakan nama yang mudah dikenali oleh tim Anda.'],
  invalid: ['Periksa data usaha', 'Nama usaha harus berisi 2–100 karakter. Buka kembali tautan asli jika referensi permintaan tidak lengkap.'],
  reserved: ['Usaha sudah terdaftar', 'Webzoka Business belum aktif. Pilih paket untuk melanjutkan ke tahap koneksi dan pembayaran.'],
  quarantined: ['Koneksi usaha tercatat', 'Webzoka Business belum aktif. Lanjutkan konfirmasi akun atau pilih paket untuk mengaktifkan akses.'],
  pending: ['Aktivasi Webzoka Business sedang diproses', 'Periksa status aktivasi melalui Customer Hub.'],
  active: ['Webzoka Business aktif', 'Usaha ini sudah dapat membuka Webzoka Business dari Aplikasi Saya.'],
  suspended: ['Akses Webzoka Business belum aktif', 'Periksa tagihan atau hubungi bantuan Webzoka untuk memulihkan akses.'],
  unconfirmed: ['Hasil belum dapat dipastikan', 'Proses mungkin sudah tersimpan. Periksa kembali atau ulangi dengan referensi yang sama; jangan membuat usaha pengganti.'],
  denied: ['Permintaan tidak diizinkan', 'Akun atau akses usaha tidak dapat diverifikasi. Masuk dengan akun Webzoka yang mendaftarkan usaha, lalu periksa kembali.'],
  blocked: ['Pendaftaran belum tersedia', 'Pembuatan usaha dan koneksi Webzoka Business belum dibuka. Tidak ada aktivasi produk melalui halaman ini.'],
}

export function WorkspaceView({ initial, keys, enabled, stockStart, returnPath, checkoutPath = null }: {
  initial: HubE1State; keys: { admissionId: string; commandId: string } | null;
  enabled: boolean; stockStart: string; returnPath: string; checkoutPath?: string | null;
}) {
  const [state, action, pending] = useActionState(createHubWorkspace.bind(null, keys), initial)
  const [title, description] = messages[state.status]
  const selected = state.selected
  const resultPath = selected ? `/hub/workspace?${new URLSearchParams(selected)}` : returnPath
  useEffect(() => {
    // Persist only non-secret selectors in the current URL after admission.
    // Reloading independently reads Core instead of trusting client state.
    if (selected) window.history.replaceState(null, '', resultPath)
  }, [selected, resultPath])
  const retry = state.status === 'unconfirmed'
  const canCreate = enabled && keys !== null && !selected && ['new', 'invalid', 'unconfirmed'].includes(state.status)
  const canConnect = enabled && selected && state.status === 'quarantined'
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <nav className={styles.nav} aria-label="Customer Hub">
          <a href="/hub/store" className={styles.brand}>
            <img src="/webzoka-v2.png" alt="Webzoka" width={111} height={24} />
            <span translate="no">Hub</span>
          </a>
          <a href={`/hub/login?next=${encodeURIComponent(resultPath)}`}>Masuk ke akun</a>
        </nav>
        <header className={styles.heading}>
          <h1>Tambahkan usaha Anda</h1>
          <p>Daftarkan nama usaha Anda dulu. Langkah ini tidak memulai langganan atau menimbulkan tagihan.</p>
        </header>
        <div className={styles.grid}>
          <section className={styles.card} aria-labelledby="workspace-status">
            <span className={styles.badge}>Webzoka Business belum aktif</span>
            <div role="status" aria-live="polite" aria-atomic="true"><h2 id="workspace-status">{title}</h2><p>{description}</p></div>
            {state.companyName && selected && <p className={styles.company}>{state.companyName}</p>}
            {!selected && keys && <form action={action}>
              <label htmlFor="company-name">Nama usaha</label>
              <input id="company-name" name="companyName" type="text" required minLength={2} maxLength={100} autoComplete="organization"
                defaultValue={state.companyName ?? ''} readOnly={retry} disabled={!canCreate || pending} aria-describedby="workspace-help" />
              <p id="workspace-help" className={styles.help}>{retry ? 'Nama usaha dan referensi permintaan dipertahankan saat mengulangi proses.' : 'Khusus usaha baru. Kepemilikan usaha yang sudah ada perlu pemeriksaan terpisah.'}</p>
              <button type="submit" disabled={!canCreate || pending}>{pending ? 'Memeriksa permintaan…' : retry ? 'Periksa permintaan yang sama' : 'Tambahkan usaha'}</button>
            </form>}
            {canConnect && <form action={stockStart} method="post">
              <input type="hidden" name="commandId" value={selected.commandId} /><input type="hidden" name="companyId" value={selected.companyId} /><input type="hidden" name="reservationId" value={selected.reservationId} />
              <button type="submit">Lanjutkan dengan akun Webzoka</button>
              <p className={styles.help}>Anda akan diminta mengonfirmasi akun. Proses ini belum mengaktifkan langganan.</p>
            </form>}
            {selected && <a className={styles.secondary} href={resultPath}>Periksa status terbaru</a>}
            {state.status === 'reserved' && <a className={styles.secondary} href={checkoutPath ?? '/hub/store#stock-packages'}>Pilih paket Webzoka Business</a>}
            {state.status === 'quarantined' && checkoutPath && <a className={styles.secondary} href={checkoutPath}>Lanjutkan pilihan paket Webzoka Business</a>}
            <p className={styles.footnote}>Langkah ini tidak memulai uji coba atau menimbulkan tagihan.</p>
          </section>
          <aside className={styles.aside} aria-label="Tahapan pendaftaran usaha">
            <h2>Tiga langkah sampai aktif</h2>
            <ol>
              <li><strong>Daftarkan usaha</strong><p>Simpan nama usaha di akun Webzoka Anda.</p></li>
              <li><strong>Siapkan akses aplikasi</strong><p>Konfirmasi akun sebelum pembayaran pertama.</p></li>
              <li><strong>Pilih paket &amp; bayar</strong><p>Webzoka Business aktif otomatis setelah pembayaran terverifikasi.</p></li>
            </ol>
            <a href="/hub/store">Jelajahi produk Webzoka</a>
          </aside>
        </div>
      </div>
    </main>
  )
}
