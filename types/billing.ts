/**
 * types/billing.ts
 * Lapisan 2 — Langganan Tenant (Duitku POP Hosted Checkout)
 *
 * Tipe untuk invoice langganan tenant via payment gateway (Duitku).
 * Mirror enum & kolom dari migration core_db/008_billing_invoices.sql
 * dan 20261229230000_billing_duitku_gateway.sql.
 */

/** Payment gateway provider aktif */
export type PaymentProvider = 'duitku' | 'manual'

/** Environment gateway — disimpan di platform_settings.duitku_mode */
export type GatewayMode = 'sandbox' | 'production'

/** Periode tagihan langganan */
export type InvoicePeriod = 'monthly' | 'yearly'

/** Status siklus hidup invoice */
export type InvoiceStatus =
  | 'unpaid' //            dibuat, belum ada upaya bayar
  | 'awaiting_payment' //  menunggu pembayaran di Duitku (VA/QRIS/e-wallet)
  | 'paid' //              settlement sukses (resultCode/statusCode "00")
  | 'failed' //            gagal / dibatalkan
  | 'expired' //           kedaluwarsa

export interface SubscriptionInvoice {
  id: string
  tenant_id: string
  subscription_id: string | null
  plan_id: string | null
  period: InvoicePeriod
  amount: number
  provider: PaymentProvider
  gateway_ref: string | null
  gateway_transaction_id: string | null
  gateway_mode: GatewayMode | null
  payment_url: string | null
  expires_at: string | null
  /** Legacy mirror columns retained for frozen Customer Hub read compatibility */
  midtrans_order_id: string | null
  redirect_url: string | null
  status: InvoiceStatus
  payment_type: string | null
  paid_at: string | null
  raw_notification: unknown | null
  created_at: string
  updated_at: string
}

// ── Display helpers ──────────────────────────────────────────────────────────

export const INVOICE_PERIOD_LABEL: Record<InvoicePeriod, string> = {
  monthly: 'Bulanan',
  yearly: 'Tahunan',
}

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  unpaid: 'Belum Bayar',
  awaiting_payment: 'Menunggu Pembayaran',
  paid: 'Lunas',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
}

export interface PortalSyncResult {
  ok: boolean
  platform: string
  status?: number
  skipped?: boolean
  error?: string
}
