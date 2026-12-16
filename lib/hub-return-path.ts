import { safeRegistrationReturn, safeStockOperatorReturnPath } from '@/lib/stock-purchase-policy'

export function normalizeAuthorizationId(value: string | null | undefined) {
  if (!value) return null
  const normalized = value.trim()
  if (!normalized || normalized.length > 512) return null
  return normalized
}

export function safeHubReturnPath(value: string | null | undefined) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return null
  }

  const operator = safeStockOperatorReturnPath(value)
  if (operator) return operator
  const destination = safeRegistrationReturn(value)
  if (destination) return destination

  try {
    const parsed = new URL(value, 'https://www.webzoka.com')
    if (parsed.origin === 'https://www.webzoka.com' && !parsed.hash &&
        ['/hub/systems', '/hub/billing', '/hub/support'].includes(parsed.pathname) &&
        (!parsed.search || (parsed.pathname === '/hub/billing' && parsed.search === '?purchase=failed'))) {
      return `${parsed.pathname}${parsed.search}`
    }
    if (parsed.origin === 'https://www.webzoka.com' && parsed.pathname === '/hub/account' && !parsed.search && !parsed.hash) {
      return '/hub/account'
    }
    if (parsed.origin === 'https://www.webzoka.com' && parsed.pathname === '/hub/workspace' && !parsed.hash) {
      const keys = [...parsed.searchParams.keys()].sort().join(',')
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      if (!keys) return '/hub/workspace'
      if (!['admissionId,commandId', 'commandId,companyId,reservationId'].includes(keys) ||
          [...parsed.searchParams.values()].some(selector => !uuid.test(selector))) return null
      if (parsed.searchParams.has('admissionId') && parsed.searchParams.get('admissionId')!.toLowerCase() ===
          parsed.searchParams.get('commandId')!.toLowerCase()) return null
      return `/hub/workspace?${parsed.searchParams.toString()}`
    }
    if (parsed.origin !== 'https://www.webzoka.com' || parsed.pathname !== '/oauth/consent') {
      return null
    }

    const authorizationId = normalizeAuthorizationId(
      parsed.searchParams.get('authorization_id'),
    )
    if (!authorizationId) return null

    const query = new URLSearchParams({ authorization_id: authorizationId })
    return `/oauth/consent?${query.toString()}`
  } catch {
    return null
  }
}

/** Password-recovery callbacks may only enter the password update screen. */
export function safeHubAuthPath(value: string | null | undefined) {
  if (!value || value.includes('\\')) return '/hub/update-password'

  try {
    const parsed = new URL(value, 'https://www.webzoka.com')
    if (
      parsed.origin !== 'https://www.webzoka.com' ||
      parsed.pathname !== '/hub/update-password'
    ) {
      return '/hub/update-password'
    }
    return '/hub/update-password'
  } catch {
    return '/hub/update-password'
  }
}
