import { ACTIVE_STOCK_ORIGIN } from '@/lib/stock-active-protocol'

export function GET() {
  return new Response(null, { status: 303, headers: {
    Location: ACTIVE_STOCK_ORIGIN + '/login/karyawan?verified=1',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  } })
}
