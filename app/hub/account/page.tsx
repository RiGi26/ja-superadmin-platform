import { headers } from 'next/headers'
import { BASIC_PRO_RELEASE_AUTHORIZED, LMS_OFFERS } from '@/lib/plan-catalog'
import { readHubAccountPageData } from '@/lib/hub-read-account'
import { readStockPurchaseOffers } from '@/lib/stock-self-payment'
import { HUB_PUBLIC_HOST, hubRequestHostname } from '@/lib/hub-navigation'
import { AccountHub, type AccountHubView } from '../_components/AccountHub'

export const metadata = { title: 'Akun Saya | Webzoka Customer Hub', referrer: 'strict-origin' as const, robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function HubAccountPage({ searchParams }: {
  searchParams: Promise<{ view?: string | string[]; googleLink?: string | string[]; launch?: string | string[]; planChange?: string | string[] }>
}) {
  const [query, requestHeaders] = await Promise.all([searchParams, headers()])
  const canonical = hubRequestHostname('', requestHeaders.get('host')) === HUB_PUBLIC_HOST
  const requested = typeof query.view === 'string' ? query.view : ''
  const view: AccountHubView = ['systems', 'products', 'billing', 'support'].includes(requested) ? requested as AccountHubView : 'home'
  const autoLaunchStock = view === 'systems' && query.launch === 'stock'
  const planChangeNotice = typeof query.planChange === 'string' ? query.planChange : null
  const showPilot = view === 'billing' && BASIC_PRO_RELEASE_AUTHORIZED &&
    process.env.LMS_DUITKU_SANDBOX === 'true' && process.env.LMS_OWNER_SSO_ENABLED === 'true'
  const loadPilotOffer = view === 'billing' && process.env.BILLING_SANDBOX_UAT_ENABLED === 'true' &&
    process.env.LMS_DUITKU_SANDBOX !== 'true'
  const [{ account, billing, lms }, pilot, storeQuote] = await Promise.all([
    readHubAccountPageData(view),
    loadPilotOffer ? import('@/lib/lms-payment-pilot').then(module => module.paymentOffer()) : Promise.resolve(null),
    view === 'products' ? readStockPurchaseOffers() : Promise.resolve(null),
  ])
  return <>
    <AccountHub canonical={canonical} pilot={pilot} account={account} view={view} billing={billing} storeQuote={storeQuote} planChangeNotice={planChangeNotice} lms={lms} googleLinkFailed={query.googleLink === 'failed'} autoLaunchStock={autoLaunchStock} />
    {showPilot && <section aria-label="Paket LMS Akses Uji">
      <h2>Webzoka LMS · Akses Uji</h2>
      <p>Khusus akun terdaftar. Akses uji berlaku selama satu bulan tanpa biaya.</p>
      {LMS_OFFERS.map(offer => <form action="/api/lms/checkout" method="post" key={offer.id}>
        <input type="hidden" name="plan" value={offer.id} />
        <button type="submit">Pilih {offer.name} · Rp{offer.price.toLocaleString('id-ID')}</button>
      </form>)}
    </section>}
  </>
}
