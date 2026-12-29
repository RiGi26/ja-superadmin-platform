import { NextResponse } from 'next/server'
import { verifySuperadmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { syncTenantPortal } from '@/lib/lms-sync'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await verifySuperadmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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

  await syncTenantPortal(id, 'manual_superadmin_sync')

  return NextResponse.json({
    ok: true,
    tenant_id: id,
    platform: tenant.platform,
  })
}
