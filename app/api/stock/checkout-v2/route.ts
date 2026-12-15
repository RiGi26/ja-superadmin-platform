import { NextResponse } from 'next/server'
import { z } from 'zod'
import { startManagedStockCheckout } from '@/lib/stock-checkout-v2'

export const runtime = 'nodejs'

const input = z.object({
  companyId: z.uuid(),
  instanceId: z.uuid(),
  planId: z.uuid(),
}).strict()

/** POST /api/stock/checkout-v2 — start the managed v2 subscription checkout. */
export async function POST(request: Request) {
  let body: unknown
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Body tidak valid.' }, { status: 400 }) }
  const parsed = input.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Data checkout tidak lengkap.' }, { status: 400 })
  const result = await startManagedStockCheckout(parsed.data)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ redirect_url: result.redirectUrl, order_id: result.orderId, invoice_id: result.invoiceId })
}
