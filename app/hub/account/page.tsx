import { BASIC_PRO_RELEASE_AUTHORIZED, LMS_OFFERS } from '@/lib/plan-catalog'
import { getHubAccount } from '@/lib/hub-account'
import { AccountHub, type AccountHubView } from '../_components/AccountHub'
import { readStockBillingAccount } from '@/lib/stock-self-payment'

export const metadata = { title: 'Akun Saya | Webzoka Customer Hub', referrer: 'strict-origin' as const, robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function HubAccountPage({ searchParams }: {
  searchParams: Promise<{ view?: string | string[]; googleLink?: string | string[]; launch?: string | string[] }>
}) {
  const query = await searchParams
  const requested = typeof query.view === 'string' ? query.view : ''
  const view: AccountHubView = ['systems', 'billing', 'support'].includes(requested) ? requested as AccountHubView : 'home'
  const autoLaunchStock = view === 'systems' && query.launch === 'stock'
  const [account, billing, lms] = await Promise.all([
    getHubAccount(), view === 'support' ? Promise.resolve(null) : readStockBillingAccount(),
    view === 'systems' ? import('@/lib/lms-pilot-owner').then(async module =>
      await module.pilotOwner() ? 'pilot' : null) : null,
  ])
  const showPilot = view === 'billing' && BASIC_PRO_RELEASE_AUTHORIZED &&
    process.env.LMS_DUITKU_SANDBOX === 'true' && process.env.LMS_OWNER_SSO_ENABLED === 'true'
  const pilot = view === 'billing' && process.env.BILLING_SANDBOX_UAT_ENABLED === 'true' &&
    process.env.LMS_DUITKU_SANDBOX !== 'true'
    ? await import('@/lib/lms-payment-pilot').then(module => module.paymentOffer()) : null
  return <>
    <AccountHub pilot={pilot} account={account} view={view} billing={billing} lms={lms} googleLinkFailed={query.googleLink === 'failed'} autoLaunchStock={autoLaunchStock} />
    {showPilot && <section aria-label="Paket LMS Sandbox">
      <h2>Webzoka LMS · Sandbox</h2>
      <p>Khusus akun uji terdaftar. Pembayaran simulasi berlaku untuk satu bulan.</p>
      {LMS_OFFERS.map(offer => <form action="/api/lms/checkout" method="post" key={offer.id}>
        <input type="hidden" name="plan" value={offer.id} />
        <button type="submit">Pilih {offer.name} · Rp{offer.price.toLocaleString('id-ID')}</button>
      </form>)}
    </section>}
  </>
}
