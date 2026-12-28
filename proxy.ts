import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { isSuperadminEmail } from '@/lib/superadmin'
import { canonicalHubUrl, hubRequestHostname, internalHubPath, publicHubPath } from '@/lib/hub-navigation'
import { HUB_PUBLIC_ROUTES } from '@/lib/hub-navigation'

/** Native membership receivers are bearer-only and verify their own authority.
 * The canonical Hub host keeps its original permission; the pinned Hub application
 * origins (deployed Hub URL or local dev URL) are admitted for the same exact routes. */
function isNativeMembershipHost(hostname: string): boolean {
  if (hostname === 'hub.webzoka.com') return true
  const hosts = new Set<string>()
  for (const value of [process.env.WEBZOKA_HUB_APP_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    if (!value) continue
    try { hosts.add(new URL(value).hostname.toLowerCase()) } catch { /* ignore malformed value */ }
  }
  return hosts.has(hostname.toLowerCase())
}

export async function proxy(request: NextRequest) {
  const hostname = hubRequestHostname(request.nextUrl.hostname, request.headers?.get('host'))
  const routingUrl = new URL(request.nextUrl)
  routingUrl.hostname = hostname
  const canonical = canonicalHubUrl(routingUrl, {
    production: process.env.VERCEL_ENV === 'production',
    configuredOrigin: process.env.WEBZOKA_HUB_APP_URL,
    method: request.method,
  })
  if (canonical) return NextResponse.redirect(canonical, 307)
  const pathname = internalHubPath(request.nextUrl.pathname, hostname)

  // Production public-domain routing. Keep the internal superadmin hostname on
  // its existing dashboard surface while the public www hostname opens the
  // unauthenticated Customer Hub Store. Legacy landing URLs continue to work
  // through permanent redirects to the new information hostname.
  const isPublicHubHost = hostname === 'www.webzoka.com'
  const isApexHost = hostname === 'webzoka.com'
  const legacyLandingPaths = new Set([
    '/pricing',
    '/seluruh-layanan',
    '/tentang-kami',
    '/kebijakan-privasi',
    '/syarat-ketentuan',
  ])
  const isLegacyLandingPath = legacyLandingPaths.has(pathname)
  const isLegacyStorePath = pathname === '/store' || pathname.startsWith('/store/')

  if ((isApexHost || isPublicHubHost) && isLegacyStorePath) {
    const destination = new URL(`https://store.webzoka.com${pathname}`)
    destination.search = request.nextUrl.search
    return NextResponse.redirect(destination, 308)
  }

  if (isApexHost || (isPublicHubHost && isLegacyLandingPath)) {
    const destination = new URL(
      isLegacyLandingPath
        ? `https://information.webzoka.com${pathname}`
        : `https://www.webzoka.com${pathname === '/' ? '/hub/store' : pathname}`,
    )
    destination.search = request.nextUrl.search
    return NextResponse.redirect(destination, 308)
  }

  if (isPublicHubHost && pathname === '/') {
    // Keep the public URL clean while serving the Store route internally.
    return NextResponse.rewrite(new URL('/hub/store', request.url))
  }

  // The pinned Hub application origins serve the same public routes as the
  // canonical public host: resolve the public path to its internal Hub route
  // before any authentication gate runs.
  if (isNativeMembershipHost(hostname)) {
    const publicRoute = HUB_PUBLIC_ROUTES.find(candidate => candidate.publicPath === pathname)
    if (publicRoute) return NextResponse.rewrite(new URL(publicRoute.internalPath, request.url))
  }

  const isHubRoute = pathname === '/hub' || pathname.startsWith('/hub/')
  const isHubLogin = pathname === '/hub/login' || pathname === '/hub/forgot-password' || pathname === '/hub/signup'
  const isOAuthConsent = pathname === '/oauth/consent'
  const isPublicHubExplore =
    (pathname === '/hub' && request.nextUrl.searchParams.get('view') === 'store') ||
    pathname === '/hub/store' ||
    pathname === '/hub/portofolio' ||
    pathname === '/hub/artikel' ||
    pathname.startsWith('/hub/artikel/') ||
    pathname === '/hub/faq' ||
    pathname === '/hub/komitmen' ||
    pathname === '/hub/onboarding/stock' ||
    pathname === '/hub/onboarding/verify'

  // Permukaan billing PUBLIK (tenant-facing / token-auth / webhook) — TIDAK boleh
  // di-gate ke login superadmin. Masing-masing punya otorisasinya sendiri:
  //   - /billing/*                  halaman tenant (selesai, langganan)
  //   - /api/billing/webhook        signature Midtrans
  //   - /api/billing/confirm        dipanggil halaman publik (rate-limited)
  //   - /api/billing/checkout-self  token HMAC bertanda tangan (Slice C)
  //   - /api/tenants/provision      HMAC BILLING_SYNC_SECRET (signup tenant Stock)
  // CATATAN: /api/billing/checkout & /lifecycle TETAP di-gate (dipakai dasbor
  // superadmin yang sudah login; keduanya juga verifySuperadmin sendiri).
  if (
    pathname.startsWith('/billing') ||
    pathname === '/api/billing/webhook' ||
    (hostname === 'hub.webzoka.com' && request.method === 'POST' && pathname === '/api/billing/duitku') ||
    pathname === '/api/billing/confirm' ||
    pathname === '/api/billing/checkout-self' ||
    pathname === '/api/billing/cancel-schedule' || // token HMAC (batal downgrade terjadwal)
    pathname === '/api/tenants/provision' || // HMAC self-auth (provisioning lintas-repo)
    pathname.startsWith('/api/public') || // read-only public data (e.g. plan prices)
    pathname === '/api/health' || // read-only uptime health check
    pathname === '/api/stock/active/authorize' || // exact bearer-only Stock bridge; handler verifies native identity
    pathname === '/api/stock/active/enroll' || // exact reciprocal enrollment; handler verifies both native identities
    (hostname === 'hub.webzoka.com' && ['/api/lms/pilot','/api/lms/owner','/api/lms/checkout','/api/lms/duitku'].includes(pathname) && request.method === 'POST') ||
    (hostname === 'hub.webzoka.com' && pathname === '/api/stock/employee' && request.method === 'GET') ||
    (hostname === 'hub.webzoka.com' && pathname === '/api/stock/team' && ['POST', 'OPTIONS'].includes(request.method)) ||
    pathname === '/api/stock/checkout-v2' || // cookie session verified by the route
    (isNativeMembershipHost(hostname) && [
      '/api/stock/membership/authorize',
      '/api/stock/membership/online',
      '/api/stock/membership/prepare',
      '/api/stock/membership/confirm',
      '/api/stock/membership/select',
      '/api/stock/membership/claim',
      '/api/stock/membership/commit',
      '/api/stock/membership/operator-confirm',
    ].includes(pathname)) || // exact native membership handlers own bearer verification
    pathname.startsWith('/api/cron') // self-auth via Bearer CRON_SECRET
  ) {
    return NextResponse.next()
  }

  if (
    pathname.startsWith('/login') ||
    isHubLogin ||
    pathname.startsWith('/unauthorized') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api/auth') ||
    pathname === '/auth/callback'
  ) {
    return NextResponse.next()
  }

  // Local-only visual preview. Never available in a production build.
  const isLocalHubPreview =
    isHubRoute &&
    process.env.NODE_ENV !== 'production' &&
    process.env.HUB_PREVIEW_MODE === 'true'
  const isSsoVisualPreview =
    isOAuthConsent &&
    process.env.HUB_SSO_PREVIEW_MODE === 'true' &&
    request.nextUrl.searchParams.get('preview') === '1'

  if (isLocalHubPreview || isSsoVisualPreview) {
    return NextResponse.next()
  }

  let response = NextResponse.next({ request })
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options))
        },
      },
    }
  )

  // getClaims verifies the access token and refreshes the cookie when needed.
  // Detailed tenant authorization remains in the Hub data-access layer.
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims

  if (isHubRoute || isOAuthConsent) {
    if (!claims?.sub && !isPublicHubExplore) {
      const loginUrl = new URL(publicHubPath('/hub/login', hostname), routingUrl)
      const accountSection = pathname === '/hub/account' &&
        ['?view=systems', '?view=billing', '?view=support'].includes(request.nextUrl.search)
      if (accountSection || isOAuthConsent || pathname === '/hub/workspace' || pathname === '/hub/checkout/stock' || (pathname === '/hub/stock/entry' && !request.nextUrl.search) || ['/hub/systems', '/hub/billing', '/hub/support'].includes(pathname)) {
        loginUrl.searchParams.set('next', `${pathname}${request.nextUrl.search}`)
      }
      return NextResponse.redirect(loginUrl)
    }
    return response
  }

  if (!claims?.sub) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  const userRole = typeof claims.user_role === 'string' ? claims.user_role : null
  const email = typeof claims.email === 'string' ? claims.email : null
  const isSuperadmin = userRole === 'superadmin' || isSuperadminEmail(email)

  if (!isSuperadmin) {
    return NextResponse.redirect(new URL('/unauthorized', request.url))
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
}
