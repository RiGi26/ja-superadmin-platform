import type { GatewayMode, PaymentProvider } from '@/types/billing'

export type GatewayTransactionStatus = 'paid' | 'pending' | 'failed' | 'expired'

export interface CreateGatewayInvoiceInput {
  orderId: string
  amount: number
  productDetails: string
  customerName: string
  customerEmail?: string | null
  customerPhone?: string | null
  returnUrl: string
  mode: GatewayMode
}

export type CreateGatewayInvoiceResult =
  | {
      ok: true
      reference: string | null
      paymentUrl: string
      expiresAt: string
      raw: unknown
    }
  | {
      ok: false
      status: number
      error: string
      raw?: unknown
    }

export interface GatewayStatusResult {
  ok: boolean
  status: GatewayTransactionStatus
  reference: string | null
  paymentType: string | null
  amount: number | null
  rawStatusCode: string | null
  raw: unknown
  error?: string
}

export interface DuitkuCallbackPayload {
  merchantCode: string
  amount: string
  merchantOrderId: string
  productDetail?: string | null
  additionalParam?: string | null
  paymentCode?: string | null
  resultCode: string
  merchantUserId?: string | null
  reference?: string | null
  signature: string
  spUserHash?: string | null
}

export interface PaymentGatewayAdapter {
  readonly provider: Exclude<PaymentProvider, 'manual'>
  getMode(): Promise<GatewayMode>
  createInvoice(input: CreateGatewayInvoiceInput): Promise<CreateGatewayInvoiceResult>
  checkStatus(args: { orderId: string; mode: GatewayMode }): Promise<GatewayStatusResult>
  verifyCallback(args: { payload: DuitkuCallbackPayload; mode: GatewayMode }): boolean
}
