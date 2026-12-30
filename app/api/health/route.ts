import { NextResponse } from 'next/server'
import { isMfaEnforced, isOperatorTableEnforced } from '@/lib/auth'

export const dynamic = 'force-dynamic'

function extractSupabaseHost(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!raw) return null
  try {
    return new URL(raw).host
  } catch {
    return null
  }
}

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
