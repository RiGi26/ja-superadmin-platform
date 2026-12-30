import { NextResponse } from 'next/server'
import { isMfaEnforced, requireSuperadminApi } from '@/lib/auth'
import { isCoreE1Mode } from '@/lib/superadmin-e1-read'
import { createAdminClient } from '@/lib/supabase/admin'
import { syncTenantPortal } from '@/lib/lms-sync'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireSuperadminApi({
    requireMfa: isMfaEnforced(),
    requireWriteRole: true,
  })
  if (!auth.ok) {
    return auth.response
  }

  if (isCoreE1Mode()) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Endpoint sync legacy sudah dipensiunkan di mode Core E1. Gunakan POST /api/admin/ops/retry-stock-activation atau /api/admin/ops/retry-authority-event.',
      },
      { status: 410, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const { id } = await context.params
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'ID tenant tidak valid.' }, { status: 400 })
  }

  const db = createAdminClient()
  const { data: tenant } = await db
    .from('tenants')
    .select('id, platform')
    .eq('id', id)
    .maybeSingle()

  if (!tenant) {
    return NextResponse.json({ error: 'Tenant tidak ditemukan.' }, { status: 404 })
  }

  const result = await syncTenantPortal(id, 'manual_superadmin_sync')

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        tenant_id: id,
        platform: tenant.platform,
        upstream_status: result.status ?? null,
        error: result.error ?? 'Sinkronisasi ke portal gagal.',
      },
      { status: result.status ? 502 : 500 },
    )
  }

  return NextResponse.json({
    ok: true,
    tenant_id: id,
    platform: tenant.platform,
    skipped: Boolean(result.skipped),
    upstream_status: result.status ?? null,
  })
}
