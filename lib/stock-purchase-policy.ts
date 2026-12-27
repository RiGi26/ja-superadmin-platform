import { APPROVED_OFFERS } from '@/lib/plan-catalog'

export const STOCK_BASIC_PLAN_ID = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2001'
export const STOCK_PRO_PLAN_ID = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2002'

// Workspace-preparation candidate; deployment requires explicit Owner authority.
// Public offers stay closed. The reviewed preparation rollout forces sandbox
// checkout off, enrolls no cohort and keeps Stock's private receiver disabled.
export const STOCK_PAID_BILLING_RUNTIME_ENABLED = true

export function stockPurchaseAvailable(catalogSalesEnabled: boolean): boolean {
  return STOCK_PAID_BILLING_RUNTIME_ENABLED && catalogSalesEnabled
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function stockPlanId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.toLowerCase()
  return APPROVED_OFFERS.some(offer => offer.platform === 'stock' && offer.id === id) ? id : null
}

export function stockCompanyId(value: unknown): string | null {
  return typeof value === 'string' && uuid.test(value) ? value.toLowerCase() : null
}

export function stockCheckoutPath(plan: string | null, company?: string): string {
  const planId = stockPlanId(plan)
  const companyId = stockCompanyId(company)
  if ((plan !== null && !planId) || (company !== undefined && !companyId)) throw new Error('INVALID_STOCK_SELECTION')
  const query = new URLSearchParams()
  if (planId) query.set('plan', planId)
  if (companyId) query.set('company', companyId)
  return query.size > 0 ? `/hub/checkout/stock?${query}` : '/hub/checkout/stock'
}

export function stockWorkspaceCreationPath(plan: string, command: string): string {
  const id = stockCompanyId(command)
  if (!id) throw new Error('INVALID_STOCK_WORKSPACE_COMMAND')
  return stockCheckoutPath(plan) + '&creation=' + id
}

const checkoutNotices = new Set([
  'closed', 'denied', 'preparation_required', 'pending', 'unavailable',
  'renewal_not_due', 'renewal_seats',
  'workspace_denied', 'workspace_unconfirmed', 'workspace_reserved',
])

function safeOAuthConsentPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  try {
    const url = new URL(value, 'https://hub.webzoka.com')
    if (url.origin !== 'https://hub.webzoka.com' || url.pathname !== '/oauth/consent' || url.hash) return null
    const keys = [...url.searchParams.keys()]
    if (keys.length !== 1 || keys[0] !== 'authorization_id') return null
    const authorizationId = url.searchParams.get('authorization_id')?.trim() ?? ''
    if (!authorizationId || authorizationId.length > 512) return null
    const query = new URLSearchParams({ authorization_id: authorizationId })
    return `/oauth/consent?${query.toString()}`
  } catch { return null }
}

/** A continuation contains selectors only. Known display notices are discarded. */
export function safeRegistrationReturn(value: unknown): string | null {
  if (typeof value === 'string' && [
    '/hub/stock/entry', '/hub/account?view=systems', '/hub/account?view=systems&launch=stock',
    '/hub/account?view=billing', '/hub/account?view=support',
  ].includes(value)) return value
  return safeStockCheckoutPath(value) ?? safeOAuthConsentPath(value)
}

export function safeStockCheckoutPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  try {
    const url = new URL(value, 'https://hub.webzoka.com')
    if (url.origin !== 'https://hub.webzoka.com' || url.hash ||
        !['/hub/checkout/stock', '/checkout/stock'].includes(url.pathname)) return null
    if (!url.search) return '/hub/checkout/stock'
    if ([...url.searchParams.keys()].some(key => !['plan', 'company', 'creation', 'result'].includes(key)) ||
        url.searchParams.getAll('plan').length > 1 || url.searchParams.getAll('company').length > 1) return null
    const notices = url.searchParams.getAll('result')
    if (notices.length > 1 || (notices.length === 1 && !checkoutNotices.has(notices[0]))) return null
    const plan = stockPlanId(url.searchParams.get('plan'))
    if (url.searchParams.has('plan') && !plan) return null
    if (url.searchParams.has('creation')) {
      const command = stockCompanyId(url.searchParams.get('creation'))
      return plan && command && url.searchParams.getAll('creation').length === 1 && !url.searchParams.has('company')
        ? stockWorkspaceCreationPath(plan, command) : null
    }
    const company = url.searchParams.has('company') ? stockCompanyId(url.searchParams.get('company')) : undefined
    return company !== null && (plan || company) ? stockCheckoutPath(plan, company) : null
  } catch { return null }
}

export function safeStockPaymentRedirect(value: unknown, mode: unknown): string | null {
  if (typeof value !== 'string' || !['sandbox', 'production'].includes(String(mode))) return null
  try {
    const url = new URL(value)
    const hostname = mode === 'sandbox' ? 'app.sandbox.midtrans.com' : 'app.midtrans.com'
    if (url.protocol !== 'https:' || url.hostname !== hostname || url.port || url.username || url.password || url.hash ||
        !url.pathname.startsWith('/snap/')) return null
    return url.href
  } catch { return null }
}
