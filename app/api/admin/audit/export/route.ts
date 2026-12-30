import { NextResponse } from 'next/server'
import { requireSuperadminApi } from '@/lib/auth'
import { buildAuditCsv } from '@/lib/audit-csv'
import {
  isCoreE1Mode,
  readCoreE1AuditLogs,
  readCoreE1AuditLogsV2,
  recordCoreE1Audit,
} from '@/lib/superadmin-e1-read'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await requireSuperadminApi()
  if (!auth.ok) return auth.response

  if (!isCoreE1Mode()) {
    return NextResponse.json(
      { ok: false, error: 'Ekspor CSV audit hanya tersedia di mode Core E1.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const url = new URL(request.url)
  const action = (url.searchParams.get('action') ?? '').trim().slice(0, 100)
  const outcome = (url.searchParams.get('outcome') ?? '').trim().slice(0, 20)
  const targetType = (url.searchParams.get('target_type') ?? '').trim().slice(0, 60)
  const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100)

  const v2 = await readCoreE1AuditLogsV2(auth.session.userId, {
    action,
    outcome,
    targetType,
    search,
    page: 1,
    pageSize: 1000,
  })

  let rows
  if (v2.ok) {
    rows = v2.data.items
  } else if (v2.missingRpc) {
    const v1 = await readCoreE1AuditLogs(auth.session.userId, { page: 1, pageSize: 100 })
    if (!v1.ok) {
      return NextResponse.json(
        { ok: false, error: v1.error },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    rows = v1.data.items
  } else {
    return NextResponse.json(
      { ok: false, error: v2.error },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  await recordCoreE1Audit({
    actorId: auth.session.userId,
    action: 'audit_export',
    targetType: 'audit_logs',
    targetId: 'csv',
    reason: 'Ekspor CSV audit log operator Superadmin',
    outcome: 'ok',
    metadata: {
      row_count: rows.length,
      filter_action: action || null,
      filter_outcome: outcome || null,
      filter_target_type: targetType || null,
      has_search: Boolean(search),
    },
  })

  const csv = buildAuditCsv(rows)
  const dateStamp = new Date().toISOString().slice(0, 10)
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="superadmin-audit-${dateStamp}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
