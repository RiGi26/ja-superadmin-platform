import type { Metadata } from 'next'
import { APPROVED_OFFERS } from '@/lib/plan-catalog'
import { managedSandboxEnabled } from '@/lib/stock-managed-sandbox'
import { StockStoreFront, type StockPlanContext, type StockStoreQuote } from '../../_components/StockStoreFront'
import { readStockBillingAccount, readStockPurchaseOffers } from '@/lib/stock-self-payment'

export const metadata: Metadata = {
  title: 'Produk & Paket | Webzoka Customer Hub',
  description: 'Bandingkan paket bulanan Webzoka Business dan informasi Webzoka LMS.',
}

export const dynamic = 'force-dynamic'

function publicDisplayQuote(): StockStoreQuote | null {
  const managed = managedSandboxEnabled()
  if (!managed) return null
  const plans = APPROVED_OFFERS
    .filter((offer) => offer.platform === 'stock')
    .sort((a, b) => a.price - b.price)
    .map((offer) => ({
      id: offer.id,
      tierDisplayName: offer.name,
      publicTier: offer.publicTier,
      priceMonthly: offer.price,
      features: offer.features,
    }))
  if (plans.length !== 2) return null
  return { salesEnabled: false, sandbox: true, loginRequired: true, plans }
}

export default async function StorePage() {
  const [liveQuote, billing] = await Promise.all([
    readStockPurchaseOffers(),
    readStockBillingAccount().catch(() => ({ status: 'unavailable' as const, workspaces: [] as [] })),
  ])
  const quote = liveQuote ?? publicDisplayQuote()
  const owned = billing.status === 'ready' && billing.workspaces.length === 1 ? billing.workspaces[0] : null
  const activePlanId = owned?.activation === 'active' ? (owned.subscription?.planId ?? null) : null
  const pendingPlanId = owned?.activation === 'pending'
    ? (owned.subscription?.planId ?? owned.invoices.find((inv) => inv.status === 'paid')?.planId ?? null)
    : null
  const planContext: StockPlanContext | null = owned
    ? {
        companyId: owned.companyId,
        companyName: owned.companyName,
        activation: owned.activation,
        currentPlanId: owned.subscription?.planId ?? owned.invoices.find((inv) => inv.status === 'paid')?.planId ?? null,
        expiresAt: owned.subscription?.expiresAt ?? null,
        scheduledPlanId: owned.subscription?.scheduledPlanId ?? null,
        activeSeatsUsed: typeof owned.activeSeatsUsed === 'number' ? owned.activeSeatsUsed : null,
        hasOpenInvoice: owned.invoices.some((inv) => inv.status === 'unpaid' || inv.status === 'awaiting_payment'),
      }
    : null
  return <StockStoreFront quote={quote} activePlanId={activePlanId} pendingPlanId={pendingPlanId} planContext={planContext} />
}
