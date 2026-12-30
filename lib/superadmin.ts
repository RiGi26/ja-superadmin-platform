// Pure edge-safe helpers for Superadmin allowlist and route surface classification.
// Safe for proxy.ts (Edge Runtime), Server Components, Route Handlers, and unit tests.

export function parseSuperadminEmails(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return [
    ...(env.SUPERADMIN_EMAIL?.split(',') ?? []),
    ...(env.SUPERADMIN_EMAILS?.split(',') ?? []),
  ]
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
}

/**
 * True when email is listed in SUPERADMIN_EMAIL or SUPERADMIN_EMAILS.
 * Case-insensitive, trimmed, comma-separated.
 */
export function isSuperadminEmail(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!email) return false
  const target = email.trim().toLowerCase()
  if (!target) return false
  return parseSuperadminEmails(env).includes(target)
}

/**
 * Retired legacy Hub, OAuth, duplicate billing, cron, and Website Orders paths.
 * These belong to webzoka-customer-hub or were removed from Superadmin scope.
 */
export const RETIRED_SUPERADMIN_PREFIXES = [
  '/hub',
  '/oauth',
  '/billing',
  '/auth/callback',
  '/api/billing',
  '/api/tenants/provision',
  '/api/cron',
  '/api/public',
  '/api/auth/google',
  '/api/auth/e1',
  '/dashboard/website-orders',
  '/dashboard/customers',
  '/dashboard/tenants/new',
  '/dashboard/leads',
] as const

export type SuperadminRouteClass = 'retired' | 'public' | 'api_admin' | 'protected'

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/dashboard'
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/dashboard')) return '/dashboard'
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return '/dashboard'
  if (trimmed !== '/dashboard' && !trimmed.startsWith('/dashboard/') && !trimmed.startsWith('/dashboard?')) {
    return '/dashboard'
  }
  return trimmed
}

export function classifySuperadminPath(pathname: string): SuperadminRouteClass {
  for (const prefix of RETIRED_SUPERADMIN_PREFIXES) {
    if (matchesPrefix(pathname, prefix)) return 'retired'
  }

  if (
    matchesPrefix(pathname, '/login') ||
    matchesPrefix(pathname, '/unauthorized') ||
    matchesPrefix(pathname, '/_next') ||
    pathname === '/api/health' ||
    matchesPrefix(pathname, '/api/auth/superadmin')
  ) {
    return 'public'
  }

  if (matchesPrefix(pathname, '/api/admin')) {
    return 'api_admin'
  }

  return 'protected'
}
