// ============================================================
// lib/payments/duitku.ts — Integrasi Duitku POP (Hosted Checkout / Create Invoice)
// untuk langganan tenant Webzoka.
//
// Kontrak resmi Duitku POP (terverifikasi terhadap duitkupg/duitku-php):
// - Base URL:
//     sandbox    → https://api-sandbox.duitku.com
//     production → https://api-prod.duitku.com
// - Create Invoice: POST /api/merchant/createInvoice
//     Headers:
//       x-duitku-merchantcode: <merchantCode>
//       x-duitku-timestamp:    <ms epoch>
//       x-duitku-signature:    sha256(merchantCode + timestamp + apiKey)
// - Check Transaction: POST /api/merchant/transactionStatus
//     Body signature: md5(merchantCode + merchantOrderId + apiKey)
// - Callback: POST application/x-www-form-urlencoded (atau JSON)
//     Signature: md5(merchantCode + amount + merchantOrderId + apiKey)
//
// Mode aktif (sandbox|production) disimpan di platform_settings.duitku_mode.
// Setiap invoice menyimpan gateway_mode saat dibuat; callback & inquiry WAJIB
// memverifikasi menggunakan mode invoice tersebut (money-safety).
// ============================================================

import { createHash, timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import type { GatewayMode } from '@/types/billing'
import type {
  CreateGatewayInvoiceInput,
  CreateGatewayInvoiceResult,
  DuitkuCallbackPayload,
  GatewayStatusResult,
  GatewayTransactionStatus,
  PaymentGatewayAdapter,
} from '@/lib/payments/types'

const DUITKU_POP_BASE_URL: Record<GatewayMode, string> = {
  sandbox: 'https://api-sandbox.duitku.com',
  production: 'https://api-prod.duitku.com',
}

export interface DuitkuConfig {
  mode: GatewayMode
  merchantCode: string
  apiKey: string
  baseUrl: string
  callbackUrl: string
  expiryMinutes: number
}

function defaultEnvMode(): GatewayMode {
  return process.env.DUITKU_ENV?.trim() === 'production' ? 'production' : 'sandbox'
}

function resolveCredentials(mode: GatewayMode): { merchantCode: string | null; apiKey: string | null } {
  const merchantCode =
    mode === 'production'
      ? process.env.DUITKU_MERCHANT_CODE_PRODUCTION?.trim() ||
        process.env.DUITKU_PRODUCTION_MERCHANT_CODE?.trim() ||
        null
      : process.env.DUITKU_MERCHANT_CODE_SANDBOX?.trim() ||
        process.env.DUITKU_SANDBOX_MERCHANT_CODE?.trim() ||
        null
  const apiKey =
    mode === 'production'
      ? process.env.DUITKU_API_KEY_PRODUCTION?.trim() ||
        process.env.DUITKU_PRODUCTION_API_KEY?.trim() ||
        null
      : process.env.DUITKU_API_KEY_SANDBOX?.trim() ||
        process.env.DUITKU_SANDBOX_API_KEY?.trim() ||
        null

  if (merchantCode && apiKey) {
    return { merchantCode, apiKey }
  }

  // Fallback env tunggal hanya berlaku bila DUITKU_ENV sesuai dengan mode yang diminta.
  if (mode === defaultEnvMode()) {
    const fallbackCode = process.env.DUITKU_MERCHANT_CODE?.trim() || null
    const fallbackKey = process.env.DUITKU_API_KEY?.trim() || null
    if (fallbackCode && fallbackKey) {
      return { merchantCode: fallbackCode, apiKey: fallbackKey }
    }
  }

  return { merchantCode: null, apiKey: null }
}

export function getDuitkuCallbackUrl(): string {
  const explicit = process.env.DUITKU_CALLBACK_URL?.trim()
  if (explicit) return explicit
  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://superadmin.webzoka.com'
  ).replace(/\/+$/, '')
  return `${appUrl}/api/billing/callback/duitku`
}

export function getDuitkuExpiryMinutes(): number {
  const raw = Number(process.env.DUITKU_EXPIRY_MINUTES ?? 1440)
  if (!Number.isFinite(raw)) return 1440
  return Math.max(15, Math.min(10080, Math.round(raw)))
}

export async function getDuitkuMode(): Promise<GatewayMode> {
  const db = createAdminClient()
  const { data, error } = await db
    .from('platform_settings')
    .select('value')
    .eq('key', 'duitku_mode')
    .maybeSingle()

  if (error) {
    console.error(`[duitku] gagal baca duitku_mode, fallback sandbox: ${error.message}`)
    return 'sandbox'
  }
  const value = data?.value
  if (value === 'production' || value === 'sandbox') return value
  return defaultEnvMode()
}

export async function setDuitkuMode(mode: GatewayMode): Promise<void> {
  const db = createAdminClient()
  const { error } = await db.from('platform_settings').upsert(
    {
      key: 'duitku_mode',
      value: mode,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' },
  )
  if (error) throw new Error(`setDuitkuMode: ${error.message}`)
}

export function normalizeGatewayMode(stored: string | null | undefined): GatewayMode {
  return stored === 'production' || stored === 'sandbox' ? stored : 'sandbox'
}

export function getDuitkuKeyStatus(): Record<GatewayMode, boolean> {
  const sb = resolveCredentials('sandbox')
  const prod = resolveCredentials('production')
  return {
    sandbox: Boolean(sb.merchantCode && sb.apiKey),
    production: Boolean(prod.merchantCode && prod.apiKey),
  }
}

export function duitkuConfigForMode(mode: GatewayMode): DuitkuConfig {
  const { merchantCode, apiKey } = resolveCredentials(mode)
  if (!merchantCode || !apiKey) {
    const suffix = mode.toUpperCase()
    throw new Error(
      `Duitku mode '${mode}' dipakai tapi kredensial belum lengkap. ` +
        `Set DUITKU_MERCHANT_CODE_${suffix} & DUITKU_API_KEY_${suffix} (atau DUITKU_${suffix}_MERCHANT_CODE & DUITKU_${suffix}_API_KEY) di environment.`,
    )
  }

  return {
    mode,
    merchantCode,
    apiKey,
    baseUrl: DUITKU_POP_BASE_URL[mode],
    callbackUrl: getDuitkuCallbackUrl(),
    expiryMinutes: getDuitkuExpiryMinutes(),
  }
}

// ── Signature helpers (exact Duitku POP formulas) ───────────────────────────

export function signDuitkuCreateInvoice(args: {
  merchantCode: string
  timestamp: string
  apiKey: string
}): string {
  return createHash('sha256')
    .update(`${args.merchantCode}${args.timestamp}${args.apiKey}`)
    .digest('hex')
}

export function signDuitkuTransactionStatus(args: {
  merchantCode: string
  merchantOrderId: string
  apiKey: string
}): string {
  return createHash('md5')
    .update(`${args.merchantCode}${args.merchantOrderId}${args.apiKey}`)
    .digest('hex')
}

export function signDuitkuCallback(args: {
  merchantCode: string
  amount: string
  merchantOrderId: string
  apiKey: string
}): string {
  return createHash('md5')
    .update(`${args.merchantCode}${args.amount}${args.merchantOrderId}${args.apiKey}`)
    .digest('hex')
}

function timingSafeHexEquals(a: string, b: string): boolean {
  const left = Buffer.from(a.trim().toLowerCase(), 'utf8')
  const right = Buffer.from(b.trim().toLowerCase(), 'utf8')
  if (left.length === 0 || left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function verifyDuitkuCallbackSignature(args: {
  payload: DuitkuCallbackPayload
  mode: GatewayMode
}): boolean {
  const { payload, mode } = args
  if (
    !payload.merchantCode ||
    !payload.amount ||
    !payload.merchantOrderId ||
    !payload.signature
  ) {
    return false
  }
  const { merchantCode, apiKey } = resolveCredentials(mode)
  if (!merchantCode || !apiKey) return false
  if (payload.merchantCode !== merchantCode) return false

  const expected = signDuitkuCallback({
    merchantCode: payload.merchantCode,
    amount: payload.amount,
    merchantOrderId: payload.merchantOrderId,
    apiKey,
  })
  return timingSafeHexEquals(expected, payload.signature)
}

export function mapDuitkuStatusCode(
  statusCode: string | null | undefined,
  statusMessage?: string | null,
): GatewayTransactionStatus {
  if (statusCode === '00') return 'paid'
  if (statusCode === '01') return 'pending'
  if (statusMessage && /expire/i.test(statusMessage)) return 'expired'
  return 'failed'
}

export function mapDuitkuCallbackResultCode(
  resultCode: string | null | undefined,
): GatewayTransactionStatus {
  if (resultCode === '00') return 'paid'
  if (resultCode === '01') return 'failed'
  return 'pending'
}

// ── Webhook observability helper (best-effort, non-blocking) ────────────────

export async function logWebhookAttempt(entry: {
  provider: string
  externalRef?: string | null
  eventType?: string | null
  httpStatus: number
  signatureValid: boolean
  payload?: unknown
  errorMessage?: string | null
}): Promise<void> {
  try {
    const db = createAdminClient()
    const { error } = await db.from('webhook_logs').insert({
      provider: entry.provider,
      external_ref: entry.externalRef ?? null,
      event_type: entry.eventType ?? null,
      http_status: entry.httpStatus,
      signature_valid: entry.signatureValid,
      payload: entry.payload ?? null,
      error_message: entry.errorMessage ?? null,
    })
    if (error) {
      console.warn('[webhook_logs] insert skipped:', error.message)
    }
  } catch (err) {
    console.warn('[webhook_logs] logging error:', err instanceof Error ? err.message : 'unknown')
  }
}

// ── Duitku POP Adapter implementation ───────────────────────────────────────

export const duitkuAdapter: PaymentGatewayAdapter = {
  provider: 'duitku',

  async getMode(): Promise<GatewayMode> {
    return getDuitkuMode()
  },

  async createInvoice(input: CreateGatewayInvoiceInput): Promise<CreateGatewayInvoiceResult> {
    const config = duitkuConfigForMode(input.mode)
    const timestamp = String(Date.now())
    const signature = signDuitkuCreateInvoice({
      merchantCode: config.merchantCode,
      timestamp,
      apiKey: config.apiKey,
    })

    const amount = Math.round(input.amount)
    const customerName = (input.customerName || 'Tenant Webzoka').slice(0, 80)
    const productDetails = input.productDetails.slice(0, 200)
    const email = input.customerEmail?.trim() || 'billing@webzoka.com'
    const phone = input.customerPhone?.trim() || ''

    const payload = {
      paymentAmount: amount,
      merchantOrderId: input.orderId,
      productDetails,
      customerVaName: customerName,
      email,
      ...(phone ? { phoneNumber: phone } : {}),
      itemDetails: [
        {
          name: productDetails.slice(0, 50),
          price: amount,
          quantity: 1,
        },
      ],
      customerDetail: {
        firstName: customerName,
        email,
        ...(phone ? { phoneNumber: phone } : {}),
      },
      callbackUrl: config.callbackUrl,
      returnUrl: input.returnUrl,
      expiryPeriod: config.expiryMinutes,
    }

    const res = await fetch(`${config.baseUrl}/api/merchant/createInvoice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-duitku-signature': signature,
        'x-duitku-timestamp': timestamp,
        'x-duitku-merchantcode': config.merchantCode,
      },
      body: JSON.stringify(payload),
    })

    const data = (await res.json().catch(() => ({}))) as {
      reference?: string
      paymentUrl?: string
      statusCode?: string
      statusMessage?: string
      Message?: string
    }

    if (!res.ok || !data.paymentUrl || (data.statusCode && data.statusCode !== '00')) {
      return {
        ok: false,
        status: res.ok ? 502 : res.status,
        error:
          data.statusMessage ||
          data.Message ||
          `Duitku createInvoice gagal (HTTP ${res.status})`,
        raw: data,
      }
    }

    const expiresAt = new Date(Date.now() + config.expiryMinutes * 60_000).toISOString()

    return {
      ok: true,
      reference: data.reference ?? null,
      paymentUrl: data.paymentUrl,
      expiresAt,
      raw: data,
    }
  },

  async checkStatus({ orderId, mode }): Promise<GatewayStatusResult> {
    const config = duitkuConfigForMode(mode)
    const signature = signDuitkuTransactionStatus({
      merchantCode: config.merchantCode,
      merchantOrderId: orderId,
      apiKey: config.apiKey,
    })

    const res = await fetch(`${config.baseUrl}/api/merchant/transactionStatus`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        merchantCode: config.merchantCode,
        merchantOrderId: orderId,
        signature,
      }),
    })

    const data = (await res.json().catch(() => ({}))) as {
      reference?: string
      amount?: string | number
      statusCode?: string
      statusMessage?: string
      paymentCode?: string
      Message?: string
    }

    if (!res.ok) {
      return {
        ok: false,
        status: 'pending',
        reference: null,
        paymentType: null,
        amount: null,
        rawStatusCode: data.statusCode ?? null,
        raw: data,
        error: data.statusMessage || data.Message || `Duitku status error (HTTP ${res.status})`,
      }
    }

    const parsedAmount =
      data.amount !== undefined && data.amount !== null && Number.isFinite(Number(data.amount))
        ? Math.round(Number(data.amount))
        : null

    return {
      ok: true,
      status: mapDuitkuStatusCode(data.statusCode, data.statusMessage),
      reference: data.reference ?? null,
      paymentType: data.paymentCode ?? null,
      amount: parsedAmount,
      rawStatusCode: data.statusCode ?? null,
      raw: data,
    }
  },

  verifyCallback({ payload, mode }): boolean {
    return verifyDuitkuCallbackSignature({ payload, mode })
  },
}
