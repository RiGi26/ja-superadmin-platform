import { NextResponse, after } from 'next/server'
import { Resend } from 'resend'
import { createAdminClient } from '@/lib/supabase/admin'
import { signBillingToken } from '@/lib/billing-link'
import { syncTenantPortal } from '@/lib/lms-sync'
import { hubAppUrl } from '@/lib/hub-app-url'
import { reconcileStockPaidActivations } from '@/lib/stock-paid-activation'
import { reconcileStockMemberEvents } from '@/lib/stock-member-delivery'
import { reconcileStockAuthorityEvents } from '@/lib/stock-authority-delivery'
import { managedStockBilling } from '@/lib/stock-billing-authority'

/**
 * GET /api/cron/subscription-lifecycle — Phase 3 (Workstream D). Dijalankan
 * harian (Vercel Cron). Beroperasi pada Core DB (SSOT langganan):
 *
 *  1. REMINDER bayar H-7/H-3/H-1 sebelum kedaluwarsa (active+trial) via email
 *     (Resend) — idempoten per (period_end, days_before) lewat subscription_events.
 *  2. trial lewat trial_ends_at → past_due + grace (kebijakan 2026-07-10: fitur
 *     terkunci langsung karena past_due bukan status aktif di portal; suspended
 *     keras menyusul setelah grace). trial_ends_at NULL = data rusak/demo → skip+log.
 *  3. active lewat current_period_end → past_due + 7 hari grace.
 *  4. past_due lewat grace → suspended (+ tenants.status='suspended').
 *
 * Tiap transisi status di-PUSH ke portal tenant via syncTenantPortal (after()) —
 * portal membaca cache lokal `tenant_entitlements`, BUKAN Core, jadi tanpa push
 * ini gate portal tidak pernah tahu status berubah.
 * Auth: Vercel Cron menyertakan `Authorization: Bearer <CRON_SECRET>`.
 */

const REMINDER_BUCKETS = [7, 3, 1]
const DAY_MS = 86_400_000

type TenantRel = { name: string | null; email: string | null; platform: string }
type SubRow = {
  id: string
  tenant_id: string
  status: string
  trial_ends_at: string | null
  current_period_end: string | null
  grace_period_ends_at: string | null
  tenants: TenantRel | null
}

export async function GET(request: Request) {
  const auth = request.headers.get('authorization')
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  after(() => reconcileStockPaidActivations())
  after(() => reconcileStockMemberEvents())
  after(() => reconcileStockAuthorityEvents())

  const db = createAdminClient()
  const now = new Date()

  const { data, error } = await db
    .from('tenant_subscriptions')
    .select(
      'id, tenant_id, status, trial_ends_at, current_period_end, grace_period_ends_at, tenants(name, email, platform)',
    )
    .in('status', ['active', 'trial', 'trialing', 'past_due'])
  if (error) {
    // A schema/relationship mismatch in a fresh pair is not transient; report a
    // skip so the schedule does not retry-storm, and keep real failures at 500.
    if (['PGRST205', 'PGRST200', '42P01', '42703'].includes(error.code ?? '')) {
      return NextResponse.json({ ok: true, checked: 0, skipped: 'subscriptions_unavailable' })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const subs = (data ?? []) as unknown as SubRow[]
  const events: { tenant_id: string; event_type: string; payload: Record<string, unknown> }[] = []
  let reminders = 0
  let pastDue = 0
  let suspended = 0
  let transitionErrors = 0

  for (const s of subs) {
    const tenant = s.tenants
    // Akhir periode yang relevan: trial → trial_ends_at, selain itu → current_period_end.
    const trial = s.status === 'trial' || s.status === 'trialing'
    const endIso = trial ? s.trial_ends_at : s.current_period_end
    const end = endIso ? new Date(endIso) : null

    // 1. Reminder sebelum kedaluwarsa (active/trial yang belum lewat).
    if ((s.status === 'active' || trial) && endIso && end && end > now && tenant?.email) {
      const daysLeft = Math.ceil((end.getTime() - now.getTime()) / DAY_MS)
      if (REMINDER_BUCKETS.includes(daysLeft)) {
        const { data: sent, error: reminderError } = await db
          .from('subscription_events')
          .select('id')
          .eq('tenant_id', s.tenant_id)
          .eq('event_type', 'payment_reminder')
          .eq('payload->>period_end', endIso)
          .eq('payload->>days_before', String(daysLeft))
          .limit(1)
          .maybeSingle()
        if (!reminderError && !sent) {
          const ok = await sendReminderEmail(tenant.email, tenant.name, tenant.platform, s.tenant_id, daysLeft, end)
          if (ok) {
            reminders++
            events.push({
              tenant_id: s.tenant_id,
              event_type: 'payment_reminder',
              payload: { period_end: endIso, days_before: daysLeft, channel: 'email' },
            })
          }
        }
      }
    }

    if (trial && !end) console.warn('[cron/lifecycle] trial without an expiry:', s.tenant_id)
    const dueAt = s.status === 'past_due' ? s.grace_period_ends_at : endIso
    if (!dueAt || !(Date.parse(dueAt) <= now.getTime())) continue

    // Core rechecks the current row under a lock shared with the payment writer.
    const transition = await db.rpc('advance_subscription_lifecycle', { p_subscription_id: s.id })
    if (transition.error || ![null, 'subscription_past_due', 'suspended'].includes(transition.data)) {
      transitionErrors++
      console.error('[cron/lifecycle] transition unavailable:', transition.error?.code)
      continue
    }
    const event = transition.data
    if (event === null) continue
    if (event === 'subscription_past_due') pastDue++
    else suspended++
    after(() => syncTenantPortal(s.tenant_id, event))
  }

  if (events.length) {
    const { error: evErr } = await db.from('subscription_events').insert(events)
    if (evErr) console.error('[cron/lifecycle] insert events:', evErr.message)
  }

  return NextResponse.json({ checked: subs.length, reminders, past_due: pastDue, suspended, transition_errors: transitionErrors },
    { status: transitionErrors ? 503 : 200 })
}

async function sendReminderEmail(
  email: string,
  name: string | null,
  platform: string,
  tenantId: string,
  daysLeft: number,
  end: Date,
): Promise<boolean> {
  try {
    const base = hubAppUrl()
    const useHubBilling = platform === 'stock' && await managedStockBilling(tenantId) !== 'legacy'
    let payUrl = `${base}/hub/account?view=billing`
    if (!useHubBilling) {
      try {
        payUrl = `${base}/billing/langganan?token=${encodeURIComponent(signBillingToken(tenantId))}`
      } catch { payUrl = '' }
    }
    const endLabel = end.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
    const cta = payUrl
      ? `<a href="${payUrl}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;">Perpanjang Sekarang</a>`
      : `<p style="font-size:14px;color:#555;">Buka menu <strong>Billing &amp; Paket</strong> di aplikasi Anda untuk memperpanjang.</p>`

    const resend = new Resend(process.env.RESEND_API_KEY)
    const { error } = await resend.emails.send({
      from: process.env.RESEND_FROM_EMAIL ?? 'noreply@webzoka.com',
      to: email,
      subject: `Langganan Anda berakhir dalam ${daysLeft} hari`,
      html: `
        <div style="font-family:sans-serif;max-width:520px;margin:0 auto;color:#1a1a1a;">
          <h2 style="color:#111;">Halo${name ? ` ${name}` : ''},</h2>
          <p>Langganan Webzoka untuk lembaga Anda akan <strong>berakhir pada ${endLabel}</strong>
             (${daysLeft} hari lagi). Perpanjang sekarang agar akses tidak terputus.</p>
          <div style="margin:22px 0;">${cta}</div>
          <p style="font-size:12px;color:#aaa;margin-top:24px;">Tim Webzoka</p>
        </div>
      `,
    }, useHubBilling ? { idempotencyKey: `subscription-reminder/${tenantId}/${end.toISOString()}/${daysLeft}` } : undefined)
    if (error) return false
    return true
  } catch (e) {
    console.error('[cron/lifecycle] reminder email gagal:', e instanceof Error ? e.message : e)
    return false
  }
}
