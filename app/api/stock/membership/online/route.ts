import { type NextRequest } from 'next/server'
import { handleStockMembershipCoreHead } from '@/lib/stock-membership-http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Database-side online check receiver. Bodyless GET only: Netlify's Next.js
 * runtime serves a GET-only route handler for the private transport. */
export async function GET(request: NextRequest) {
  return handleStockMembershipCoreHead(request)
}