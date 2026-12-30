import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { classifySuperadminPath, isSuperadminEmail } from '@/lib/superadmin'

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const routeClass = classifySuperadminPath(pathname)

  if (routeClass === 'retired') {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Not Found' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    })
  }

  if (routeClass === 'public') {
    return NextResponse.next()
  }

  let response = NextResponse.next({ request })
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          )
        },
      },
    },
  )

  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims
  const isAnonymous = claims?.is_anonymous === true

  if (!claims?.sub || isAnonymous) {
    if (routeClass === 'api_admin') {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    return NextResponse.redirect(new URL('/login', request.url))
  }

  const userRole = typeof claims.user_role === 'string' ? claims.user_role : null
  const email = typeof claims.email === 'string' ? claims.email : null
  const isSuperadmin = userRole === 'superadmin' || isSuperadminEmail(email)

  if (!isSuperadmin) {
    if (routeClass === 'api_admin') {
      return NextResponse.json(
        { error: 'Forbidden' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    return NextResponse.redirect(new URL('/unauthorized', request.url))
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
}
