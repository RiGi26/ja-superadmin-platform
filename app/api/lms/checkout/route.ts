import { lmsPayment } from '@/lib/lms-payment'

export function POST(request: Request) {
  return lmsPayment(request, false)
}
