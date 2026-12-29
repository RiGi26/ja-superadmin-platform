import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import type { StockBillingAccount } from '@/lib/stock-self-payment'
import { STOCK_E1_APP_ORIGIN } from '@/lib/e1-realm'
import { APPROVED_OFFERS } from '@/lib/plan-catalog'
import { STOCK_MEMBERSHIP_RUNTIME_ENABLED } from '@/lib/stock-membership-protocol'
import { stockCheckoutPath } from '@/lib/stock-purchase-policy'
import { HUB_PUBLIC_HOST, publicHubHref } from '@/lib/hub-navigation'
import { formatStockBillingDate, getStockInvoiceExpiry, stockInvoiceDetailRows, stockInvoiceDisplay } from '@/lib/stock-invoice-display'
import styles from './stock-billing.module.css'
import { refreshStockInvoiceAction } from '../checkout/stock/actions'
import { cancelStockDowngradeAction } from '../account/actions'
import { StockActivationStatus } from './StockActivationStatus'
import { StockInvoiceDeadline, StockInvoiceExpirySync } from './StockInvoiceExpirySync'
import { AutoStockLaunch } from './AutoStockLaunch'

const states = { not_started: 'Belum berlangganan', pending: 'Menunggu aktivasi', active: 'Aktif', suspended: 'Akses belum aktif' }

function activationTone(state: keyof typeof states) {
  if (state === 'active') return styles.status_active
  if (state === 'pending') return styles.status_pending
  if (state === 'suspended') return styles.status_suspended
  return styles.status_not_started
}

function invoiceTone(status: string) {
  if (status === 'paid') return styles.status_paid
  if (status === 'awaiting_payment') return styles.status_awaiting_payment
  if (status === 'unpaid') return styles.status_unpaid
  if (status === 'expired') return styles.status_expired
  return styles.status_failed
}

export function StockBillingPanel({ billing, systemsOnly = false, autoLaunch = false, canonical = false }: { billing: StockBillingAccount; systemsOnly?: boolean; autoLaunch?: boolean; canonical?: boolean }) {
  const href = (path: string) => publicHubHref(path, canonical ? HUB_PUBLIC_HOST : null)
  if (billing.status !== 'ready') return null
  if (billing.workspaces.length > 1) return <section className={styles.panel}><p>Hubungi bantuan untuk memeriksa kepemilikan usaha sebelum melanjutkan.</p><a className={styles.secondary} href={href('/hub/account?view=support')}>Hubungi bantuan</a></section>
  return <section className={styles.section} aria-label={systemsOnly ? 'Akses Webzoka Business' : 'Langganan Webzoka Business'}>
    {billing.workspaces.length === 0 ? <div className={styles.panel}><h2>Mulai langganan Webzoka Business</h2><p>Pilih paket dan tambahkan usaha sebelum membayar.</p><Link className={styles.primary} href={href('/hub/account?view=products')}>Pilih paket</Link></div> : billing.workspaces.map(workspace => {
      const offer = APPROVED_OFFERS.find(item => item.id === workspace.subscription?.planId && item.platform === 'stock')
      const scheduledOffer = workspace.subscription?.scheduledPlanId
        ? APPROVED_OFFERS.find(item => item.id === workspace.subscription?.scheduledPlanId && item.platform === 'stock') ?? null
        : null
      const membership = workspace.accessProtocol === 'membership'
      const entryPath = membership ? '/api/auth/stock-membership/selection/start' : '/api/auth/e1/start'
      const paid = workspace.invoices.find(invoice => invoice.status === 'paid')
      const outstanding = workspace.invoices.some(invoice => ['unpaid', 'awaiting_payment'].includes(invoice.status))
      const hasFailedOrExpired = workspace.invoices.some(invoice => ['failed', 'expired'].includes(invoice.status))
      const canEnter = workspace.activation === 'active' && (!membership || STOCK_MEMBERSHIP_RUNTIME_ENABLED)
      const preferredRenewalOffer = scheduledOffer ?? offer
      return <article id={`stock-${workspace.companyId}`} key={workspace.companyId} className={styles.panel}>
        <div className={styles.title}>
          <div>
            <h2>{workspace.companyName}</h2>
            <p>Webzoka Business{offer ? ` · ${offer.name}` : ''}</p>
          </div>
          <span className={`${styles.status} ${activationTone(workspace.activation)}`}>{states[workspace.activation]}</span>
        </div>
        {workspace.activation === 'pending' && <><p className={styles.notice} role="status">Pembayaran berhasil. Kami sedang mengaktifkan Webzoka Business untuk usaha Anda. Anda tidak perlu membayar lagi.</p>
          {paid ? <StockActivationStatus key={paid.id} invoiceId={paid.id} className={styles.primary} />
            : <a href={href('/hub/account?view=support')}>Hubungi bantuan</a>}</>}
        {workspace.subscription?.expiresAt && <p>Masa langganan hingga {formatStockBillingDate(workspace.subscription.expiresAt)}.</p>}
        {!systemsOnly && workspace.activation === 'active' && scheduledOffer && (
          <div className={styles.scheduledNotice} role="status">
            <p>
              <strong>Dijadwalkan turun ke {scheduledOffer.name}</strong>
              {workspace.subscription?.expiresAt ? ` setelah ${formatStockBillingDate(workspace.subscription.expiresAt)}` : ''}.
              {' '}Paket {offer?.name ?? 'Pro'} tetap aktif hingga periode berakhir.
            </p>
            <form action={cancelStockDowngradeAction}>
              <input type="hidden" name="company" value={workspace.companyId} />
              <input type="hidden" name="returnView" value="billing" />
              <button className={styles.secondary} type="submit">Batalkan jadwal</button>
            </form>
          </div>
        )}
        <div className={styles.actions}>
          {canEnter ? (
            autoLaunch && systemsOnly && billing.workspaces.length === 1 ? (
              <AutoStockLaunch
                action={`${STOCK_E1_APP_ORIGIN}${entryPath}`}
                companyId={workspace.companyId}
                reservationId={workspace.reservationId}
                commandId={randomUUID()}
                companyName={workspace.companyName}
                buttonClassName={styles.primary}
              />
            ) : (
              <form method="post" action={`${STOCK_E1_APP_ORIGIN}${entryPath}`}>
                <input type="hidden" name="companyId" value={workspace.companyId} /><input type="hidden" name="reservationId" value={workspace.reservationId} /><input type="hidden" name="commandId" value={randomUUID()} />
                <button className={styles.primary}>Buka Webzoka Business</button>
              </form>
            )
          ) : !outstanding && ['not_started', 'suspended'].includes(workspace.activation) && (
            <Link className={styles.primary} href={preferredRenewalOffer ? stockCheckoutPath(preferredRenewalOffer.id, workspace.companyId) : href('/hub/account?view=products')}>
              {workspace.activation === 'suspended' && preferredRenewalOffer
                ? `Perpanjang dengan ${preferredRenewalOffer.name}`
                : offer ? (hasFailedOrExpired ? 'Buat tagihan baru' : 'Periksa langganan') : 'Pilih paket'}
            </Link>
          )}
          {!systemsOnly && workspace.activation === 'active' && (
            <Link className={styles.secondary} href={href('/hub/account?view=products')} prefetch={false}>
              Ubah paket
            </Link>
          )}
          {!systemsOnly && membership && workspace.hasPaidContract && offer && workspace.activation === 'suspended' &&
            workspace.subscription?.expiresAt &&
            APPROVED_OFFERS.filter(item => item.platform === 'stock' && item.id !== preferredRenewalOffer?.id).map(item =>
              <Link key={item.id} className={styles.secondary} href={stockCheckoutPath(item.id, workspace.companyId)}>Perpanjang dengan {item.name}</Link>)}
          {systemsOnly && <a className={outstanding && !canEnter && workspace.activation !== 'pending' ? styles.primary : styles.secondary}
            href={href('/hub/account?view=billing')}>Lihat tagihan</a>}
        </div>
        {!systemsOnly && <section aria-label={`Riwayat tagihan ${workspace.companyName}`} className={styles.history}><h3>Riwayat tagihan</h3>
          {workspace.invoices.length === 0 ? <p>Belum ada tagihan untuk usaha ini.</p> : <ul className={styles.invoices}>{workspace.invoices.map(invoice => {
            const display = stockInvoiceDisplay(workspace.companyName, invoice)
            const isOpen = ['unpaid', 'awaiting_payment'].includes(invoice.status)
            const expiry = isOpen ? getStockInvoiceExpiry(invoice.createdAt) : null
            const pastWindow = Boolean(expiry?.expired)
            return <li key={invoice.id}>
              <div className={styles.invoiceMeta}>
                <strong>{display.plan}</strong>
                <span>{display.createdAt}</span>
                {isOpen && expiry && !pastWindow && (
                  <StockInvoiceDeadline
                    invoiceId={invoice.id}
                    expiresAtMs={expiry.expiresAtMs}
                    deadlineLabel={expiry.label}
                    deadlineClassName={styles.invoiceDeadline}
                    syncWrapperClassName={styles.expirySync}
                    buttonClassName={styles.secondary}
                  />
                )}
              </div>
              <strong className={styles.amount}>{display.amount}</strong>
              <span className={`${styles.invoiceStatus} ${invoiceTone(invoice.status)}`}>{display.status}</span>
              <div className={styles.invoiceControls}>
                {isOpen && !pastWindow && display.offer && (
                  <Link className={styles.invoicePrimaryAction} href={stockCheckoutPath(display.offer.id, workspace.companyId)}>Lanjutkan pembayaran</Link>
                )}
                {isOpen && !pastWindow && (
                  <form action={refreshStockInvoiceAction}>
                    <input type="hidden" name="invoice" value={invoice.id} />
                    <button className={styles.invoiceAction}>Periksa pembayaran</button>
                  </form>
                )}
              </div>
              {isOpen && pastWindow && (
                <div className={styles.expirySync}>
                  <StockInvoiceExpirySync invoiceId={invoice.id} className={styles.secondary} />
                </div>
              )}
              <details className={styles.invoiceDetails}>
                <summary>Lihat rincian tagihan</summary>
                <dl>{stockInvoiceDetailRows(display).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                <a className={styles.invoiceAction} href={`/hub/stock/invoices/${workspace.companyId}/${invoice.id}`}>Unduh rincian tagihan (.txt)</a>
              </details>
            </li>
          })}</ul>}
        </section>}
      </article>
    })}
  </section>
}
