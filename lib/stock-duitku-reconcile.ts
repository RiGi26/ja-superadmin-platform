import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { duitkuSandbox } from '@/lib/stock-duitku'

export async function reconcileDuitku(order: string, callback?: { reference: string; code: string; amount: number }) {
  const db = createAdminClient()
  const api = duitkuSandbox()
  const found = await db.rpc('stock_dk_lookup', { p_order: order })
  if (found.error) throw Error('DK_LOOKUP')
  const row = found.data
  if (!row && !callback) return null
  if (!row || row.merchant !== api.merchant || !row.reference ||
      (callback && (callback.reference !== row.reference || callback.amount !== row.amount))) throw Error('DK_BINDING')
  if (row.status === 'paid' || row.status === 'failed') {
    if (callback && (row.status === 'paid') !== (callback.code === '00')) throw Error('DK_CONFLICT')
    return { paid: false }
  }
  const code = await api.status('DK-' + order, row.reference, row.amount)
  if (code === '01') return { paid: false, pending: true }
  if (callback && (code === '00') !== (callback.code === '00')) throw Error('DK_CONFLICT')
  const result = await db.rpc('stock_dk_apply', { p_order: order, p_amount: row.amount,
    p_reference: row.reference, p_merchant: api.merchant, p_code: code })
  if (result.error || typeof result.data !== 'boolean') throw Error('DK_APPLY')
  return { paid: result.data, tenant: row.tenant, invoice: row.id }
}
