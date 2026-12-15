import 'server-only'

import { APPROVED_OFFERS } from '@/lib/plan-catalog'

/** Selects the fixed catalog contract for this process. Database admission and
 * order guards independently authorize the caller and workspace. */
export function wz05TrialOffer(tier = process.env.WZ05_SANDBOX_TIER ?? 'basic') {
  return APPROVED_OFFERS.find(offer => offer.platform === 'stock' && offer.publicTier === tier)
}

export function wz06RenewalRuntime() {
  const until = Date.parse(process.env.WZ06_PRIVATE_UNTIL ?? '')
  const now = Date.now()
  return process.env.CODESPACE_NAME === 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp' &&
    process.env.WEBZOKA_HUB_APP_URL === 'http://localhost:3000' &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co' &&
    until > now && until <= Math.min(now + 6 * 60 * 60_000, Date.parse('2026-12-25T09:27:00Z'))
}

export function wz06OrderId(orderId: string) {
  return /^WZ06-SUB-\d{4}-[A-F0-9]{8}-MON$/.test(orderId)
}
