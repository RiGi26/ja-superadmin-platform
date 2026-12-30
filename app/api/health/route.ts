import { NextResponse } from 'next/server'
import { isMfaEnforced, isOperatorTableEnforced } from '@/lib/auth'
import { extractSupabaseHost, resolveSuperadminDataSource } from '@/lib/superadmin-e1-schemas'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabaseHost = extractSupabaseHost()
  const dbConfigured = Boolean(
    supabaseHost &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  )

  return NextResponse.json(
    {
      ok: dbConfigured,
      service: 'superadmin',
      dataSource: resolveSuperadminDataSource(),
      dbConfigured,
      dbTarget: supabaseHost,
      mfaEnforced: isMfaEnforced(),
      operatorTableEnforced: isOperatorTableEnforced(),
      timestamp: new Date().toISOString(),
    },
    {
      status: dbConfigured ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}
