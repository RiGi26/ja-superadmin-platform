import { duitkuAdapter } from '@/lib/payments/duitku'
import type { PaymentGatewayAdapter } from '@/lib/payments/types'

export * from '@/lib/payments/types'
export {
  duitkuAdapter,
  duitkuConfigForMode,
  getDuitkuCallbackUrl,
  getDuitkuExpiryMinutes,
  getDuitkuKeyStatus,
  getDuitkuMode,
  logWebhookAttempt,
  mapDuitkuCallbackResultCode,
  mapDuitkuStatusCode,
  normalizeGatewayMode,
  setDuitkuMode,
  signDuitkuCallback,
  signDuitkuCreateInvoice,
  signDuitkuTransactionStatus,
  verifyDuitkuCallbackSignature,
} from '@/lib/payments/duitku'

export function getActivePaymentAdapter(): PaymentGatewayAdapter {
  return duitkuAdapter
}
