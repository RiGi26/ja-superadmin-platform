import { NextResponse } from 'next/server'
import { requireSuperadminApi } from '@/lib/auth'
import {
  isCoreE1Mode,
  readCoreE1Companies,
  readCoreE1GlobalLookup,
  readCoreE1Invoices,
} from '@/lib/superadmin-e1-read'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await requireSuperadminApi()
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
  if (q.length < 2) {
    return NextResponse.json(
      { ok: true, companies: [], invoices: [], deliveries: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  if (!isCoreE1Mode()) {
    return NextResponse.json(
      { ok: false, error: 'Global lookup hanya tersedia di mode Core E1.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const res = await readCoreE1GlobalLookup(auth.session.userId, q, 10)
  if (res.ok) {
    return NextResponse.json(
      { ok: true, ...res.data },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  if (res.missingRpc) {
    // Graceful fallback before 20261230235000_superadmin_ops_suite is applied.
    const [compRes, invRes] = await Promise.all([
      readCoreE1Companies(auth.session.userId, { search: q, pageSize: 8 }),
      readCoreE1Invoices(auth.session.userId, { pageSize: 40 }),
    ])
    const needle = q.toLowerCase()
    const companies = compRes.ok
      ? compRes.data.items.map((c) => ({
          company_id: c.company_id,
          display_name: c.display_name,
          company_status: c.company_status,
          owner_email: c.owner_email,
        }))
      : []
    const invoices = invRes.ok
      ? invRes.data.items
          .filter(
            (i) =>
              i.id.toLowerCase().includes(needle) ||
              (i.order_ref ?? '').toLowerCase().includes(needle) ||
              (i.company_name ?? '').toLowerCase().includes(needle),
          )
          .slice(0, 8)
          .map((i) => ({
            id: i.id,
            company_id: i.company_id,
            company_name: i.company_name,
            product: i.product,
            order_ref: i.order_ref,
            status: i.status,
            amount: i.amount,
          }))
      : []

    return NextResponse.json(
      { ok: true, companies, invoices, deliveries: [], fallback: true },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    { ok: false, error: res.error },
    { status: 500, headers: { 'Cache-Control': 'no-store' } },
  )
}
