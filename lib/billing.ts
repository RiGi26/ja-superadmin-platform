// ============================================================
// lib/billing.ts — Logika langganan tenant terpusat (Lapisan 2).
//   - createSubscriptionCheckout: buat invoice + Duitku hosted checkout link
//     (insert 2-fase, idempoten reuse) → redirectUrl.
//   - markInvoicePaid / markInvoiceStatus: dipakai callback & confirm.
// Idempotensi + efek aktivasi langganan (perpanjang periode, set status tenant,
// catat subscription_events) di-satu-tempat-kan di sini.
// ============================================================

import { after } from 'next/server'
import { addMonths, addYears } from 'date-fns'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActivePaymentAdapter } from '@/lib/payments'
import { syncTenantPortal } from '@/lib/lms-sync'
import { sendSubscriptionPaidEmail } from '@/lib/billing-email'
import { getPromoCampaign, isCampaignActive, type AdminDb } from '@/lib/platform-settings'
import { hubAppUrl } from '@/lib/hub-app-url'
import type { InvoicePeriod } from '@/types/billing'

// Peringkat tier (lintas-platform, by enum subscription_plans.tier). Dipakai
// untuk membedakan upgrade (naik) vs downgrade (turun). Display name beda
// per-platform (stock pro=Growth, enterprise=Pro) tapi enum-nya konsisten.
const TIER_RANK: Record<string, number> = { starter: 1, pro: 2, enterprise: 3 }
function tierRank(tier?: string | null): number {
  return TIER_RANK[tier ?? ''] ?? 0
}
const DAY_MS = 86_400_000

// ── Promo kampanye (Fase 2) ──────────────────────────────────────────────────
// Diskon 50% × 3 bulan pertama, KHUSUS tier Pro (enterprise), BULANAN saja,
// OTOMATIS saat kampanye aktif. Dihitung server-side; portal (LMS/Stock) tak tahu.

// Berapa invoice promo (enterprise bulanan berpromo) yang SUDAH dibayar tenant.
// 1 invoice paid berpromo = 1 "bulan" promo terpakai → cap di campaign.months.
export async function countPaidPromoInvoices(db: AdminDb, tenantId: string): Promise<number> {
  const { data, error } = await db
    .from('subscription_invoices')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('status', 'paid')
    .gt('promo_discount_percent', 0)
  if (error) {
    console.error(`[promo] countPaidPromoInvoices gagal: ${error.message}`)
    return 0
  }
  return (data ?? []).length
}

type ResolvedPromo = { amountOverride: number; promoCode: string; promoDiscountPercent: number }

// Tentukan promo untuk sebuah checkout. null = tak berlaku. Aturan:
// BULANAN saja · tier == tier kampanye · kampanye aktif (dalam window) · tenant
// belum pakai `months` invoice promo. Jalur upgrade pro-rata TIDAK memanggil ini.
async function resolvePromoForCheckout(args: {
  db: AdminDb
  tenantId: string
  tier: string | null | undefined
  period: InvoicePeriod
  priceMonthly: number | null | undefined
}): Promise<ResolvedPromo | null> {
  const { db, tenantId, tier, period, priceMonthly } = args
  if (period !== 'monthly') return null
  const campaign = await getPromoCampaign(db)
  if (!isCampaignActive(campaign)) return null
  if (tier !== campaign.tier) return null
  const base = Math.round(Number(priceMonthly ?? 0))
  if (!Number.isFinite(base) || base <= 0) return null
  const pct = Math.max(0, Math.min(100, Math.round(campaign.discountPct)))
  if (pct <= 0) return null
  const used = await countPaidPromoInvoices(db, tenantId)
  if (used >= campaign.months) return null
  const amountOverride = Math.round(base * (1 - pct / 100))
  if (amountOverride <= 0) return null
  return { amountOverride, promoCode: campaign.code, promoDiscountPercent: pct }
}

// ── createSubscriptionCheckout ───────────────────────────────────────────────

export type CreateCheckoutResult =
  | { ok: true; invoiceId: string; redirectUrl: string; amount: number; reused: boolean }
  | { ok: false; status: number; error: string }

/**
 * Buat invoice langganan + Snap token untuk sebuah tenant.
 * Harga OTORITATIF dihitung server dari subscription_plans (price_monthly /
 * price_yearly) — tidak pernah dari input klien. Insert 2-fase (row → Snap →
 * simpan order_id/token). Idempoten: bila invoice hidup untuk kombinasi
 * langganan+paket+periode yang sama sudah punya redirect_url, dipakai ulang.
 */
export async function createSubscriptionCheckout(args: {
  tenantId: string
  planId: string
  period: InvoicePeriod
  // 'renew' (default) = aktivasi/perpanjangan penuh → markInvoicePaid +1 periode.
  // 'upgrade' = upgrade pro-rata di tengah periode → set tier, periode TAK ditambah.
  changeType?: 'renew' | 'upgrade'
  firstPurchaseOnly?: boolean
  // Nominal pro-rata dihitung pemanggil (selfServiceChange); bila ada, dipakai
  // sebagai harga invoice menggantikan harga penuh paket.
  amountOverride?: number
  // Penanda promo (Fase 2) — bila diisi, disimpan di invoice untuk audit + hitung
  // kuota. `amountOverride` yang membawa nominal terdiskon; kolom ini metadata.
  promoCode?: string
  promoDiscountPercent?: number
}): Promise<CreateCheckoutResult> {
  const db = createAdminClient()
  const { tenantId, planId, period, changeType = 'renew', amountOverride, promoCode, promoDiscountPercent } = args

  // 1. Tenant harus ada.
  const { data: tenant } = await db
    .from('tenants')
    .select('id, name, email, phone, status')
    .eq('id', tenantId)
    .maybeSingle()
  if (!tenant) return { ok: false, status: 404, error: 'Tenant tidak ditemukan.' }

  // 2. Plan harus ada & aktif. Harga otoritatif dari sini.
  const { data: plan } = await db
    .from('subscription_plans')
    .select('id, name, platform, tier, price_monthly, price_yearly, is_active')
    .eq('id', planId)
    .maybeSingle()
  if (!plan) return { ok: false, status: 404, error: 'Paket tidak ditemukan.' }
  if (!plan.is_active) return { ok: false, status: 400, error: 'Paket tidak aktif.' }

  const rawAmount =
    typeof amountOverride === 'number'
      ? amountOverride
      : period === 'yearly'
        ? plan.price_yearly
        : plan.price_monthly
  const amount = Math.round(Number(rawAmount))
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      status: 400,
      error:
        typeof amountOverride === 'number'
          ? 'Nominal pro-rata tidak valid.'
          : `Harga paket "${plan.name}" untuk periode ${period} belum diset.`,
    }
  }

  // 3. Get-or-create tenant_subscriptions (invoice mengikat ke satu langganan).
  let subscriptionId: string
  const { data: existingSub, error: existingSubError } = await db
    .from('tenant_subscriptions')
    .select('id')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (args.firstPurchaseOnly && (existingSubError || existingSub !== null)) {
    return { ok: false, status: 409, error: 'Muat ulang halaman Tagihan sebelum melanjutkan.' }
  }
  if (existingSub) {
    subscriptionId = existingSub.id
  } else {
    const { data: newSub, error: subErr } = await db
      .from('tenant_subscriptions')
      .insert({ tenant_id: tenantId, plan_id: planId, status: 'unpaid' })
      .select('id')
      .single()
    if (subErr || !newSub) {
      return { ok: false, status: 500, error: subErr?.message ?? 'Gagal membuat langganan.' }
    }
    subscriptionId = newSub.id
  }

  // 4. Idempotensi: pakai invoice hidup yang sudah punya link dan belum kedaluwarsa.
  const { data: live } = await db
    .from('subscription_invoices')
    .select('id, payment_url, redirect_url, expires_at')
    .eq('subscription_id', subscriptionId)
    .eq('plan_id', planId)
    .eq('period', period)
    .eq('change_type', changeType)
    .in('status', ['unpaid', 'awaiting_payment'])
    .maybeSingle()
  const liveUrl = live?.payment_url ?? live?.redirect_url ?? null
  const liveStillValid = !live?.expires_at || new Date(live.expires_at) > new Date()
  if (live && liveUrl && liveStillValid) {
    return { ok: true, invoiceId: live.id, redirectUrl: liveUrl, amount, reused: true }
  }
  if (live && !liveStillValid) {
    await db
      .from('subscription_invoices')
      .update({ status: 'expired', updated_at: new Date().toISOString() })
      .eq('id', live.id)
      .in('status', ['unpaid', 'awaiting_payment'])
  }

  const adapter = getActivePaymentAdapter()
  const mode = await adapter.getMode()

  // 5. Fase 1: insert (gateway_ref null) untuk dapat id.
  const { data: inv, error: insErr } = await db
    .from('subscription_invoices')
    .insert({
      tenant_id: tenantId,
      subscription_id: subscriptionId,
      plan_id: planId,
      period,
      amount,
      status: 'unpaid',
      provider: adapter.provider,
      gateway_mode: mode,
      change_type: changeType,
      promo_code: promoCode ?? null,
      promo_discount_percent: promoDiscountPercent ?? null,
    })
    .select('id')
    .single()
  if (insErr || !inv) {
    // 23505 = unique_violation: invoice hidup utk kombinasi ini balapan dgn proses lain.
    if ((insErr as { code?: string } | null)?.code === '23505') {
      const { data: existing } = await db
        .from('subscription_invoices')
        .select('id, payment_url, redirect_url')
        .eq('subscription_id', subscriptionId)
        .eq('plan_id', planId)
        .eq('period', period)
        .eq('change_type', changeType)
        .in('status', ['unpaid', 'awaiting_payment'])
        .maybeSingle()
      const existingUrl = existing?.payment_url ?? existing?.redirect_url ?? null
      if (existing && existingUrl) {
        return {
          ok: true,
          invoiceId: existing.id,
          redirectUrl: existingUrl,
          amount,
          reused: true,
        }
      }
    }
    return { ok: false, status: 500, error: insErr?.message ?? 'Gagal membuat invoice.' }
  }

  const year = new Date().getFullYear()
  const orderId = `WZ-SUB-${year}-${inv.id.slice(0, 8).toUpperCase()}-${
    period === 'yearly' ? 'YR' : 'MON'
  }`
  const periodLabel = period === 'yearly' ? 'Tahunan' : 'Bulanan'
  const productDetails = promoDiscountPercent
    ? `Langganan ${plan.name} (${periodLabel}) -${promoDiscountPercent}%`
    : `Langganan ${plan.name} (${periodLabel}) — Webzoka`
  // Payment return URL is customer-facing and must return to the public Hub
  // hostname, not the internal superadmin hostname.
  const finishUrl = `${hubAppUrl()}/billing/selesai?inv=${inv.id}`

  const gatewayRes = await adapter.createInvoice({
    orderId,
    amount,
    productDetails,
    customerName: tenant.name ?? 'Tenant Webzoka',
    customerEmail: tenant.email,
    customerPhone: tenant.phone,
    returnUrl: finishUrl,
    mode,
  })

  if (!gatewayRes.ok) {
    await db
      .from('subscription_invoices')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', inv.id)
    return {
      ok: false,
      status: gatewayRes.status >= 400 && gatewayRes.status < 600 ? gatewayRes.status : 502,
      error: gatewayRes.error,
    }
  }

  await db
    .from('subscription_invoices')
    .update({
      gateway_ref: orderId,
      gateway_transaction_id: gatewayRes.reference,
      payment_url: gatewayRes.paymentUrl,
      expires_at: gatewayRes.expiresAt,
      // Mirror ke kolom legacy agar snapshot Customer Hub yang frozen tetap menampilkan nomor order & link.
      midtrans_order_id: orderId,
      redirect_url: gatewayRes.paymentUrl,
      status: 'awaiting_payment',
      updated_at: new Date().toISOString(),
    })
    .eq('id', inv.id)

  return { ok: true, invoiceId: inv.id, redirectUrl: gatewayRes.paymentUrl, amount, reused: false }
}

// ── Self-service change: renew / upgrade(pro-rata) / downgrade(scheduled) ─────

export type SelfChangeResult =
  | {
      ok: true
      kind: 'checkout'
      changeType: 'renew' | 'upgrade'
      invoiceId: string
      redirectUrl: string
      amount: number
      reused: boolean
    }
  | { ok: true; kind: 'scheduled'; scheduledTier: string; effectiveAt: string | null }
  | { ok: true; kind: 'applied'; tier: string } // upgrade pro-rata Rp0 → langsung berlaku
  | { ok: false; status: number; error: string }

/**
 * Orkestrasi perubahan paket self-service berdasarkan paket berjalan vs dipilih:
 *   - tak ada periode aktif / tier sama → RENEW (checkout penuh, +1 periode).
 *   - tier NAIK (periode masih jalan)   → UPGRADE pro-rata (bayar selisih; tier
 *       berlaku seketika; periode TAK ditambah). Selisih ≤ 0 → langsung berlaku.
 *   - tier TURUN (periode masih jalan)  → DOWNGRADE dijadwalkan ke perpanjangan
 *       berikutnya (tanpa bayar; fitur tetap sampai periode habis).
 * Harga pro-rata dihitung server (otoritatif).
 */
export async function selfServiceChange(args: {
  tenantId: string
  planId: string
  period: InvoicePeriod
  firstPurchaseOnly?: boolean
}): Promise<SelfChangeResult> {
  const db = createAdminClient()
  const { tenantId, planId, period } = args

  const { data: selPlan } = await db
    .from('subscription_plans')
    .select('id, tier, price_monthly, price_yearly, is_active')
    .eq('id', planId)
    .maybeSingle()
  if (!selPlan) return { ok: false, status: 404, error: 'Paket tidak ditemukan.' }
  if (!selPlan.is_active) return { ok: false, status: 400, error: 'Paket tidak aktif.' }

  // Promo kampanye (Fase 2) — dihitung sekali; hanya menempel di jalur RENEW
  // (aktivasi/perpanjangan penuh). Upgrade pro-rata TIDAK dapat promo.
  const promo = await resolvePromoForCheckout({
    db,
    tenantId,
    tier: selPlan.tier,
    period,
    priceMonthly: selPlan.price_monthly,
  })

  const { data: sub, error: subError } = await db
    .from('tenant_subscriptions')
    .select('id, plan_id, status, current_period_start, current_period_end')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (args.firstPurchaseOnly && (subError || sub !== null)) {
    return { ok: false, status: 409, error: 'Muat ulang halaman Tagihan sebelum melanjutkan.' }
  }

  const now = new Date()
  const periodEnd = sub?.current_period_end ? new Date(sub.current_period_end) : null
  const isActiveRunning = !!sub && sub.status === 'active' && periodEnd != null && periodEnd > now

  function asCheckout(
    res: CreateCheckoutResult,
    changeType: 'renew' | 'upgrade',
  ): SelfChangeResult {
    if (!res.ok) return res
    return {
      ok: true,
      kind: 'checkout',
      changeType,
      invoiceId: res.invoiceId,
      redirectUrl: res.redirectUrl,
      amount: res.amount,
      reused: res.reused,
    }
  }

  // Tanpa periode aktif berjalan (baru/trial/expired/suspended) → aktivasi/perpanjangan penuh.
  if (!isActiveRunning || !sub) {
    return asCheckout(
      await createSubscriptionCheckout({ tenantId, planId, period, changeType: 'renew', ...(promo ?? {}),
        ...(args.firstPurchaseOnly ? { firstPurchaseOnly: true } : {}) }),
      'renew',
    )
  }

  // Tier paket berjalan.
  let curPlan: { tier: string; price_monthly: number | null; price_yearly: number | null } | null =
    null
  if (sub.plan_id) {
    const { data } = await db
      .from('subscription_plans')
      .select('tier, price_monthly, price_yearly')
      .eq('id', sub.plan_id)
      .maybeSingle()
    curPlan = data ?? null
  }
  const curRank = tierRank(curPlan?.tier)
  const newRank = tierRank(selPlan.tier)

  // Tier sama → perpanjang penuh (+1 periode).
  if (newRank === curRank) {
    return asCheckout(
      await createSubscriptionCheckout({ tenantId, planId, period, changeType: 'renew', ...(promo ?? {}) }),
      'renew',
    )
  }

  // DOWNGRADE → jadwalkan ke perpanjangan berikutnya (tanpa bayar).
  if (newRank < curRank) {
    const nowIso = now.toISOString()
    const { error } = await db
      .from('tenant_subscriptions')
      .update({ scheduled_plan_id: planId, scheduled_plan_set_at: nowIso, updated_at: nowIso })
      .eq('id', sub.id)
    if (error) return { ok: false, status: 500, error: error.message }
    await db.from('subscription_events').insert({
      tenant_id: tenantId,
      event_type: 'plan_change_scheduled',
      payload: { scheduled_plan_id: planId, effective_at: sub.current_period_end, from_plan_id: sub.plan_id },
    })
    return { ok: true, kind: 'scheduled', scheduledTier: selPlan.tier, effectiveAt: sub.current_period_end }
  }

  // UPGRADE → pro-rata sisa periode; tier berlaku seketika, periode tak ditambah.
  const startMs = sub.current_period_start ? Date.parse(sub.current_period_start) : NaN
  const endMs = periodEnd.getTime()
  const totalMs = Number.isFinite(startMs) && endMs > startMs ? endMs - startMs : null
  const isYearly = totalMs != null ? totalMs > 60 * DAY_MS : period === 'yearly'
  const remMs = Math.max(0, endMs - now.getTime())
  const frac = totalMs != null ? Math.max(0, Math.min(1, remMs / totalMs)) : 0
  const oldPrice = Number((isYearly ? curPlan?.price_yearly : curPlan?.price_monthly) ?? 0)
  const newPrice = Number((isYearly ? selPlan.price_yearly : selPlan.price_monthly) ?? 0)
  const prorated = Math.max(0, Math.round((newPrice - oldPrice) * frac))
  const upgPeriod: InvoicePeriod = isYearly ? 'yearly' : 'monthly'

  // Selisih ≤ 0 (mis. harga sama) → langsung berlaku tanpa bayar.
  if (prorated <= 0) {
    const nowIso = now.toISOString()
    await db
      .from('tenant_subscriptions')
      .update({ plan_id: planId, scheduled_plan_id: null, scheduled_plan_set_at: null, updated_at: nowIso })
      .eq('id', sub.id)
    await db.from('tenants').update({ plan_tier: selPlan.tier, updated_at: nowIso }).eq('id', tenantId)
    await db.from('subscription_events').insert({
      tenant_id: tenantId,
      event_type: 'plan_changed',
      payload: { plan_id: planId, tier: selPlan.tier, prorated: 0 },
    })
    try {
      after(() => syncTenantPortal(tenantId, 'plan_changed'))
    } catch {
      /* di luar request scope — reconcile menambal */
    }
    return { ok: true, kind: 'applied', tier: selPlan.tier }
  }

  return asCheckout(
    await createSubscriptionCheckout({
      tenantId,
      planId,
      period: upgPeriod,
      changeType: 'upgrade',
      amountOverride: prorated,
    }),
    'upgrade',
  )
}

/** Batalkan downgrade terjadwal (tenant berubah pikiran). Idempoten. */
export async function cancelScheduledChange(
  tenantId: string,
): Promise<{ ok: boolean; error?: string }> {
  const db = createAdminClient()
  const { data: sub } = await db
    .from('tenant_subscriptions')
    .select('id, scheduled_plan_id')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!sub?.scheduled_plan_id) return { ok: true } // tak ada yang dibatalkan
  const nowIso = new Date().toISOString()
  const { error } = await db
    .from('tenant_subscriptions')
    .update({ scheduled_plan_id: null, scheduled_plan_set_at: null, updated_at: nowIso })
    .eq('id', sub.id)
  if (error) return { ok: false, error: error.message }
  await db
    .from('subscription_events')
    .insert({ tenant_id: tenantId, event_type: 'plan_change_cancelled', payload: { manual: true } })
  return { ok: true }
}

// ── Webhook / confirm side ───────────────────────────────────────────────────

/**
 * Latch invoice ke 'paid' secara idempotent + aktifkan langganan. firstTransition
 * = true HANYA pada notifikasi paid pertama. Pada transisi pertama: perpanjang
 * tenant_subscriptions (period_end += periode), set status tenant 'active', dan
 * catat subscription_events. Aman terhadap retry & race (update bersyarat).
 */
export async function markInvoicePaid(args: {
  orderId: string
  paymentType?: string | null
  reference?: string | null
  raw?: unknown
}): Promise<{ firstTransition: boolean; tenantId?: string }> {
  const db = createAdminClient()
  const nowIso = new Date().toISOString()

  // Latch: hanya transisi pertama (status != paid) yang menghasilkan row.
  const { data: inv, error } = await db
    .from('subscription_invoices')
    .update({
      status: 'paid',
      paid_at: nowIso,
      payment_type: args.paymentType ?? null,
      ...(args.reference ? { gateway_transaction_id: args.reference } : {}),
      raw_notification: args.raw ?? null,
      updated_at: nowIso,
    })
    .eq('gateway_ref', args.orderId)
    .neq('status', 'paid')
    .select('id, tenant_id, subscription_id, plan_id, period, amount, change_type')
    .maybeSingle()

  if (error) {
    console.error('[billing] markInvoicePaid error:', error.message)
    return { firstTransition: false }
  }
  if (!inv) return { firstTransition: false } // sudah paid sebelumnya / order tak ada

  // Tier paket untuk sinkronisasi tenants.plan_tier.
  let planTier: string | null = null
  if (inv.plan_id) {
    const { data: plan } = await db
      .from('subscription_plans')
      .select('tier')
      .eq('id', inv.plan_id)
      .maybeSingle()
    planTier = plan?.tier ?? null
  }

  // Perpanjang/aktivasi: +1 periode. Upgrade pro-rata: ganti tier saja, periode
  // TIDAK ditambah (tenant cuma bayar selisih untuk sisa periode berjalan).
  if (inv.subscription_id) {
    const isUpgrade = inv.change_type === 'upgrade'
    const { data: sub } = await db
      .from('tenant_subscriptions')
      .select('current_period_start, current_period_end')
      .eq('id', inv.subscription_id)
      .maybeSingle()

    const subUpdate: Record<string, unknown> = {
      status: 'active',
      plan_id: inv.plan_id,
      grace_period_ends_at: null,
      cancelled_at: null,
      // Pembayaran apa pun membatalkan downgrade terjadwal (tenant pilih paket ini).
      scheduled_plan_id: null,
      scheduled_plan_set_at: null,
      updated_at: nowIso,
    }
    if (!isUpgrade) {
      const now = new Date(nowIso)
      const prevEnd = sub?.current_period_end ? new Date(sub.current_period_end) : null
      const base = prevEnd && prevEnd > now ? prevEnd : now
      const newEnd = inv.period === 'yearly' ? addYears(base, 1) : addMonths(base, 1)
      subUpdate.current_period_start = sub?.current_period_start ?? nowIso
      subUpdate.current_period_end = newEnd.toISOString()
    }

    const { error: subErr } = await db
      .from('tenant_subscriptions')
      .update(subUpdate)
      .eq('id', inv.subscription_id)
    if (subErr) console.error('[billing] update subscription error:', subErr.message)
  }

  // Aktifkan tenant + sinkron tier.
  const { error: tenantErr } = await db
    .from('tenants')
    .update({
      status: 'active',
      ...(planTier ? { plan_tier: planTier } : {}),
      updated_at: nowIso,
    })
    .eq('id', inv.tenant_id)
  if (tenantErr) console.error('[billing] update tenant error:', tenantErr.message)

  // Audit trail (append-only).
  const { error: evErr } = await db.from('subscription_events').insert([
    {
      tenant_id: inv.tenant_id,
      event_type: 'payment_received',
      payload: {
        invoice_id: inv.id,
        subscription_id: inv.subscription_id,
        plan_id: inv.plan_id,
        period: inv.period,
        amount: inv.amount,
        gateway_ref: args.orderId,
        gateway_transaction_id: args.reference ?? null,
        payment_type: args.paymentType ?? null,
      },
    },
    {
      tenant_id: inv.tenant_id,
      event_type: 'subscription_activated',
      payload: {
        invoice_id: inv.id,
        subscription_id: inv.subscription_id,
        plan_id: inv.plan_id,
        period: inv.period,
      },
    },
  ])
  if (evErr) console.error('[billing] subscription_events insert error:', evErr.message)

  // Propagate to the tenant's portal cache on activation (Stock or LMS). Lives here
  // (not just in the callback) so EVERY paid path triggers it — callback AND
  // /api/billing/confirm (the finish-return poll, which often wins the race).
  // No-op for platforms without a portal sync yet.
  try {
    after(() => syncTenantPortal(inv.tenant_id, 'subscription_activated'))
    // Email konfirmasi pembelian — hanya tercapai pada transisi pertama ke paid
    // (latch di atas), jadi race callback/confirm tidak mengirim dobel.
    after(() => sendSubscriptionPaidEmail(inv.id))
  } catch {
    // after() outside a request scope — skip; reconcile/callback covers it.
  }

  return { firstTransition: true, tenantId: inv.tenant_id }
}

// ── Lifecycle manual (superadmin) ────────────────────────────────────────────

export type LifecycleAction =
  | 'activate' //     aktifkan manual (mis. bayar offline) — set periode baru dari sekarang
  | 'extend' //       perpanjang 1 siklus di atas periode berjalan
  | 'suspend' //      tangguhkan (akses dimatikan), periode dipertahankan
  | 'reactivate' //   batalkan penangguhan
  | 'cancel' //       batalkan langganan
  | 'change_plan' //  ganti paket (tier) tanpa ubah periode/harga

export type LifecycleResult =
  | { ok: true; event: string }
  | { ok: false; status: number; error: string }

const EVENT_BY_ACTION: Record<LifecycleAction, string> = {
  activate: 'subscription_activated',
  extend: 'subscription_extended',
  suspend: 'suspended',
  reactivate: 'reactivated',
  cancel: 'subscription_cancelled',
  change_plan: 'plan_changed',
}

/**
 * Terapkan aksi siklus-hidup langganan secara manual (tanpa payment gateway).
 * Dipakai superadmin dari /dashboard/tenants/[id]. Menjaga konsistensi
 * tenant_subscriptions + tenants.status + catat subscription_events (append-only).
 * TIDAK menyentuh uang (pembayaran lewat jalur Duitku di createSubscriptionCheckout/markInvoicePaid).
 */
export async function applyLifecycleAction(args: {
  tenantId: string
  action: LifecycleAction
  period?: InvoicePeriod // wajib utk activate/extend
  planId?: string //        wajib utk change_plan
}): Promise<LifecycleResult> {
  const db = createAdminClient()
  const { tenantId, action } = args
  const nowIso = new Date().toISOString()
  const now = new Date(nowIso)

  const { data: tenant } = await db
    .from('tenants')
    .select('id, status')
    .eq('id', tenantId)
    .maybeSingle()
  if (!tenant) return { ok: false, status: 404, error: 'Tenant tidak ditemukan.' }

  // Langganan terbaru (boleh belum ada).
  const { data: sub } = await db
    .from('tenant_subscriptions')
    .select('id, plan_id, status, current_period_start, current_period_end')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const subUpdate: Record<string, unknown> = { updated_at: nowIso }
  const tenantUpdate: Record<string, unknown> = { updated_at: nowIso }
  const payload: Record<string, unknown> = { manual: true }

  switch (action) {
    case 'activate':
    case 'extend': {
      const period = args.period
      if (period !== 'monthly' && period !== 'yearly') {
        return { ok: false, status: 400, error: "period harus 'monthly' atau 'yearly'." }
      }
      const prevEnd = sub?.current_period_end ? new Date(sub.current_period_end) : null
      // activate = periode baru dari sekarang; extend = tumpuk di atas periode berjalan.
      const base = action === 'extend' && prevEnd && prevEnd > now ? prevEnd : now
      const newEnd = period === 'yearly' ? addYears(base, 1) : addMonths(base, 1)
      subUpdate.status = 'active'
      subUpdate.current_period_start =
        action === 'activate' ? nowIso : sub?.current_period_start ?? nowIso
      subUpdate.current_period_end = newEnd.toISOString()
      subUpdate.grace_period_ends_at = null
      subUpdate.cancelled_at = null
      tenantUpdate.status = 'active'
      tenantUpdate.suspended_at = null
      tenantUpdate.cancelled_at = null
      payload.period = period
      payload.current_period_end = newEnd.toISOString()
      break
    }
    case 'suspend': {
      subUpdate.status = 'past_due'
      tenantUpdate.status = 'suspended'
      tenantUpdate.suspended_at = nowIso
      break
    }
    case 'reactivate': {
      subUpdate.status = 'active'
      tenantUpdate.status = 'active'
      tenantUpdate.suspended_at = null
      tenantUpdate.cancelled_at = null
      break
    }
    case 'cancel': {
      subUpdate.status = 'cancelled'
      subUpdate.cancelled_at = nowIso
      tenantUpdate.status = 'cancelled'
      tenantUpdate.cancelled_at = nowIso
      break
    }
    case 'change_plan': {
      const planId = args.planId
      if (!planId) return { ok: false, status: 400, error: 'plan_id wajib untuk ganti paket.' }
      const { data: plan } = await db
        .from('subscription_plans')
        .select('id, tier, is_active')
        .eq('id', planId)
        .maybeSingle()
      if (!plan) return { ok: false, status: 404, error: 'Paket tidak ditemukan.' }
      if (!plan.is_active) return { ok: false, status: 400, error: 'Paket tidak aktif.' }
      subUpdate.plan_id = planId
      tenantUpdate.plan_tier = plan.tier
      payload.plan_id = planId
      payload.tier = plan.tier
      break
    }
    default:
      return { ok: false, status: 400, error: 'Aksi tidak dikenal.' }
  }

  // Terapkan ke langganan. Bila belum ada langganan: activate/extend membuatnya
  // baru (agar periode benar-benar tersimpan); change_plan butuh langganan dulu.
  if (sub) {
    const { error: subErr } = await db
      .from('tenant_subscriptions')
      .update(subUpdate)
      .eq('id', sub.id)
    if (subErr) return { ok: false, status: 500, error: subErr.message }
  } else if (action === 'activate' || action === 'extend') {
    const { error: subErr } = await db
      .from('tenant_subscriptions')
      .insert({ tenant_id: tenantId, ...subUpdate })
    if (subErr) return { ok: false, status: 500, error: subErr.message }
  } else if (action === 'change_plan') {
    return { ok: false, status: 400, error: 'Tenant belum punya langganan untuk diganti paketnya.' }
  }

  const { error: tenantErr } = await db.from('tenants').update(tenantUpdate).eq('id', tenantId)
  if (tenantErr) return { ok: false, status: 500, error: tenantErr.message }

  const event = EVENT_BY_ACTION[action]
  const { error: evErr } = await db.from('subscription_events').insert({
    tenant_id: tenantId,
    event_type: event,
    payload: { ...payload, subscription_id: sub?.id ?? null },
  })
  if (evErr) console.error('[billing] lifecycle event insert error:', evErr.message)

  // Propagate to the tenant's portal cache (Stock/LMS; no-op for other platforms).
  try {
    after(() => syncTenantPortal(tenantId, event))
  } catch {
    // after() outside a request scope (e.g. a script) — skip; reconcile covers it.
  }

  return { ok: true, event }
}

/**
 * Update status NON-paid (awaiting_payment/failed/expired) — forward-only:
 * tidak menurunkan invoice yang sudah 'paid'.
 */
export async function markInvoiceStatus(args: {
  orderId: string
  status: 'awaiting_payment' | 'failed' | 'expired'
  paymentType?: string | null
  reference?: string | null
  raw?: unknown
}): Promise<void> {
  const db = createAdminClient()
  const { error } = await db
    .from('subscription_invoices')
    .update({
      status: args.status,
      payment_type: args.paymentType ?? null,
      ...(args.reference ? { gateway_transaction_id: args.reference } : {}),
      raw_notification: args.raw ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('gateway_ref', args.orderId)
    .neq('status', 'paid')
  if (error) console.error('[billing] markInvoiceStatus error:', error.message)
}
