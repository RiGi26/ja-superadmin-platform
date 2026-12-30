import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  isCoreE1Mode,
  readCoreE1CompanyAuthorityOutbox,
  readCoreE1CompanyDetail,
} from '@/lib/superadmin-e1-read'
import { readPortalPresenceSnapshot } from '@/lib/portal-presence'
import { normalizeDuitkuStockOrderRef } from '@/lib/superadmin-hub-bridge'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { CompanyPresenceCard } from '@/components/dashboard/CompanyPresenceCard'
import { OpsActionDialog } from '@/components/dashboard/OpsActionDialog'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  ArrowLeft,
  Building2,
  User,
  CreditCard,
  Clock,
  Users,
  AlertTriangle,
  ReceiptText,
  GraduationCap,
  Truck,
} from 'lucide-react'
import { SyncPortalButton } from '@/components/dashboard/SyncPortalButton'
import { InvoiceActions } from '@/components/dashboard/InvoiceActions'
import {
  INVOICE_STATUS_META,
  StatusPill,
  TENANT_STATUS_META,
  getStatusMeta,
} from '@/components/dashboard/StatusPill'
import {
  formatRupiah,
  resolveInvoicePaymentUrl,
  resolveInvoiceRef,
} from '@/lib/dashboard-billing'
import { getPlatformLabel, getPlatformMeta, getPlatformShortLabel, isActivePlatform } from '@/lib/dashboard-platforms'

const EVENT_LABEL: Record<string, string> = {
  trial_started: 'Trial dimulai',
  trial_extended: 'Trial diperpanjang',
  subscription_activated: 'Subscription aktif',
  subscription_extended: 'Subscription diperpanjang',
  subscription_cancelled: 'Subscription dibatalkan',
  payment_received: 'Pembayaran diterima',
  payment_failed: 'Pembayaran gagal',
  plan_changed: 'Plan diubah',
  suspended: 'Ditangguhkan',
  reactivated: 'Diaktifkan kembali',
}

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

type Tenant = {
  id: string
  name: string
  slug: string
  platform: string | null
  status: string
  plan_tier: string | null
  owner_user_id: string | null
  linked_tenant_id: string | null
  trial_ends_at: string | null
  created_at: string
}
type Owner = { full_name: string; email: string; phone: string | null } | null
type Sub = {
  status: string
  current_period_start: string | null
  current_period_end: string | null
  plan_id: string | null
} | null
type Plan = { tier_display_name: string; price_monthly: number } | null
type Member = { user_id: string; role: string; joined_at: string | null }
type Event = { id: string; event_type: string; created_at: string | null }
type UserRow = { id: string; full_name: string; email: string }
type InvoiceRow = {
  id: string
  period: string
  amount: number
  status: string
  gateway_ref?: string | null
  gateway_mode?: string | null
  payment_url?: string | null
  midtrans_order_id?: string | null
  redirect_url?: string | null
  payment_type?: string | null
  created_at: string
}

export default async function TenantDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const session = await requireSuperadminPage()
  const { id } = await params

  if (isCoreE1Mode()) {
    const [res, authorityRes, presenceSnapshot] = await Promise.all([
      readCoreE1CompanyDetail(session.userId, id),
      readCoreE1CompanyAuthorityOutbox(session.userId, id, 20),
      readPortalPresenceSnapshot(session.userId, 5),
    ])
    if (!res.ok) {
      return (
        <div className="space-y-5 max-w-4xl">
          <Link
            href="/dashboard/tenants"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft size={14} /> Kembali ke daftar company
          </Link>
          <CoreE1ErrorBanner error={res.error} missingRpc={res.missingRpc} />
        </div>
      )
    }

    if (!res.data) notFound()

    const { company, owner, portals, business, invoices, deliveries, learn_pilot, audit_logs } = res.data
    const companyPresence = presenceSnapshot.items.find((i) => i.companyId === company.id) ?? null
    const authorityEvents = authorityRes.ok ? authorityRes.data : []
    const canWrite = session.role === 'superadmin'
    const companyStatus = getStatusMeta(TENANT_STATUS_META, company.status)
    const subStatus = business?.subscription
      ? getStatusMeta(TENANT_STATUS_META, business.subscription.status)
      : null

    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <Link
            href="/dashboard/tenants"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
          >
            <ArrowLeft size={14} /> Kembali ke daftar company
          </Link>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">{company.display_name}</h1>
                <StatusPill label="Core E1" tone="info" className="text-[11px]" />
              </div>
              <p className="text-xs text-muted-foreground mt-1 font-mono">{company.id}</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {portals.map((pt) => {
                const pm = getPlatformMeta(pt.portal_type)
                return (
                  <StatusPill
                    key={pt.id}
                    label={`${getPlatformShortLabel(pt.portal_type)} (${pt.lifecycle_status})`}
                    tone={pm?.tone ?? 'neutral'}
                  />
                )
              })}
              <StatusPill label={companyStatus.label} tone={companyStatus.tone} dot />
            </div>
          </div>
        </div>

        <CompanyPresenceCard
          companyId={company.id}
          initialPresence={companyPresence}
          initialCheckedAt={presenceSnapshot.checkedAt}
          initialPortals={presenceSnapshot.portals}
          windowMinutes={presenceSnapshot.windowMinutes}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <Building2 size={14} /> Informasi Company
            </div>
            <div className="space-y-3 text-sm">
              <Row label="Nama" value={company.display_name} />
              <Row label="Revisi" value={String(company.revision)} mono />
              <Row label="Dibuat" value={safeFormat(company.created_at, 'd MMM yyyy HH:mm')} />
              {business?.slug ? <Row label="Slug Business" value={business.slug} mono /> : null}
              {company.retired_at ? (
                <Row label="Retired" value={safeFormat(company.retired_at, 'd MMM yyyy')} highlight />
              ) : null}
            </div>
          </div>

          <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <User size={14} /> Owner Utama
            </div>
            {owner ? (
              <div className="space-y-3 text-sm">
                <Row label="Email" value={owner.email ?? '-'} mono />
                <Row label="Subject ID" value={owner.core_subject} mono />
                <Row
                  label="Email Terverifikasi"
                  value={owner.email_confirmed_at ? safeFormat(owner.email_confirmed_at, 'd MMM yyyy') : 'Belum'}
                />
                <Row label="Login Terakhir" value={safeFormat(owner.last_sign_in_at, 'd MMM yyyy HH:mm')} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Owner aktif tidak ditemukan.</p>
            )}
          </div>

          <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <CreditCard size={14} /> Langganan Webzoka Business
            </div>
            {business?.subscription ? (
              <div className="space-y-3 text-sm">
                <Row label="Paket" value={business.subscription.plan_name ?? business.plan_tier ?? '-'} />
                <Row
                  label="Harga"
                  value={
                    business.subscription.price_monthly != null
                      ? `${formatRupiah(business.subscription.price_monthly)}/bln`
                      : '-'
                  }
                />
                <div className="flex justify-between items-center gap-4">
                  <span className="text-muted-foreground flex-shrink-0">Status</span>
                  {subStatus ? <StatusPill label={subStatus.label} tone={subStatus.tone} dot /> : <span>-</span>}
                </div>
                <Row
                  label="Operator Aktif"
                  value={`${business.active_seats_used}${business.subscription.max_users ? ` / ${business.subscription.max_users}` : ''}`}
                />
                <Row
                  label="Berakhir"
                  value={safeFormat(business.subscription.current_period_end ?? business.subscription.trial_ends_at, 'd MMM yyyy')}
                />
                {business.subscription.scheduled_plan_name ? (
                  <Row
                    label="Jadwal Turun"
                    value={`${business.subscription.scheduled_plan_name} (${safeFormat(business.subscription.scheduled_plan_set_at, 'd MMM')})`}
                    highlight
                  />
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Belum memiliki langganan Business.</p>
            )}
          </div>

          <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <GraduationCap size={14} /> Webzoka Learn Pilot (C4)
            </div>
            {learn_pilot ? (
              <div className="space-y-3 text-sm">
                <Row label="Paket Pilot" value={`Learn ${learn_pilot.plan_name}`} />
                <Row label="Reservasi" value={learn_pilot.reserved ? 'Aktif (Reserved)' : 'Belum'} />
                <Row label="Referensi" value={learn_pilot.reference ?? '-'} mono />
                <Row label="Dibayar" value={safeFormat(learn_pilot.paid_at, 'd MMM yyyy HH:mm')} />
                <Row label="Berlaku s.d." value={safeFormat(learn_pilot.expires_at, 'd MMM yyyy')} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Belum terdaftar pada pilot Learn C4.</p>
            )}
          </div>
        </div>

        {/* Deliveries */}
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <Truck size={14} /> Delivery Aktivasi Business ({deliveries.length})
            </div>
          </div>
          {deliveries.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">Belum ada catatan delivery aktivasi.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-2.5 text-left font-medium">Delivery ID</th>
                    <th className="px-4 py-2.5 text-left font-medium">State</th>
                    <th className="px-4 py-2.5 text-left font-medium">ACK</th>
                    <th className="px-4 py-2.5 text-right font-medium">Dibuat</th>
                    <th className="px-4 py-2.5 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((d) => (
                    <tr key={d.delivery_id} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{d.delivery_id}</td>
                      <td className="px-4 py-3">
                        <StatusPill
                          label={d.state}
                          tone={d.state === 'active' ? 'success' : d.state === 'pending' ? 'danger' : 'neutral'}
                          dot
                        />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {safeFormat(d.acknowledged_at, 'd MMM yyyy HH:mm')}
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                        {safeFormat(d.created_at, 'd MMM yyyy HH:mm')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {d.state === 'pending' ? (
                          <OpsActionDialog
                            action={{
                              kind: 'retry_stock_activation',
                              companyId: company.id,
                              ...(business?.core_tenant_id ? { tenantId: business.core_tenant_id } : {}),
                              invoiceId: d.invoice_id,
                              targetLabel: `${company.display_name} · invoice ${d.invoice_id.slice(0, 8)}`,
                            }}
                            mfaVerified={session.mfaVerified}
                            canWrite={canWrite}
                            compact
                          />
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Invoices */}
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <ReceiptText size={14} /> Riwayat Invoice ({invoices.length})
            </div>
            <Link href="/dashboard/subscriptions?tab=invoices" className="text-xs font-medium text-primary hover:underline">
              Semua invoice
            </Link>
          </div>
          {invoices.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">Belum ada invoice untuk company ini.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-2.5 text-left font-medium">Order Ref</th>
                    <th className="px-4 py-2.5 text-left font-medium">Mode</th>
                    <th className="px-4 py-2.5 text-right font-medium">Nominal</th>
                    <th className="px-4 py-2.5 text-left font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const statusMeta = getStatusMeta(INVOICE_STATUS_META, inv.status)
                    return (
                      <tr key={inv.id} className="border-b border-border/60 last:border-0">
                        <td className="px-4 py-3">
                          <p className="font-mono text-xs text-foreground">{inv.order_ref ?? inv.id.slice(0, 8)}</p>
                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            {safeFormat(inv.created_at, 'd MMM yyyy HH:mm')}
                            {inv.payment_type ? ` · ${inv.payment_type}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground font-mono">
                          {inv.mode ?? '-'}
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                          {formatRupiah(inv.amount)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            <InvoiceActions invoiceId={inv.id} status={inv.status} paymentUrl={inv.payment_url} compact />
                            {(inv.status === 'awaiting_payment' || inv.status === 'unpaid') &&
                            inv.order_ref &&
                            normalizeDuitkuStockOrderRef(inv.order_ref) ? (
                              <OpsActionDialog
                                action={{
                                  kind: 'reconcile_duitku_invoice',
                                  orderRef: inv.order_ref,
                                  invoiceId: inv.id,
                                  targetLabel: `${inv.order_ref} · ${formatRupiah(inv.amount)}`,
                                }}
                                mfaVerified={session.mfaVerified}
                                canWrite={canWrite}
                                compact
                              />
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Authority Outbox per Company */}
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <AlertTriangle size={14} /> Authority Outbox ({authorityEvents.length})
            </div>
            <Link href="/dashboard/ops" className="text-xs font-medium text-primary hover:underline">
              Ops Monitor
            </Link>
          </div>
          {authorityEvents.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">
              {authorityRes.ok
                ? 'Belum ada event pencabutan/perubahan peran untuk company ini.'
                : 'RPC authority outbox company belum aktif di Core E1.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[560px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-2.5 text-left font-medium">Event</th>
                    <th className="px-4 py-2.5 text-left font-medium">ACK</th>
                    <th className="px-4 py-2.5 text-right font-medium">Waktu</th>
                    <th className="px-4 py-2.5 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {authorityEvents.map((ev) => (
                    <tr key={ev.id} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{ev.event_type}</td>
                      <td className="px-4 py-3">
                        <StatusPill
                          label={ev.acknowledged_at ? 'ACK' : 'Pending'}
                          tone={ev.acknowledged_at ? 'success' : 'warning'}
                          dot
                        />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                        {safeFormat(ev.created_at, 'd MMM yyyy HH:mm')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {!ev.acknowledged_at ? (
                          <OpsActionDialog
                            action={{
                              kind: 'retry_authority_event',
                              eventId: ev.id,
                              targetLabel: `${ev.event_type} · ${ev.id.slice(0, 12)}`,
                            }}
                            mfaVerified={session.mfaVerified}
                            canWrite={canWrite}
                            compact
                          />
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Audit Logs */}
        <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
              <Clock size={14} /> Riwayat Audit Operator ({audit_logs.length})
            </div>
            <Link
              href={`/dashboard/audit?q=${encodeURIComponent(company.id)}`}
              className="text-xs font-medium text-primary hover:underline"
            >
              Semua audit
            </Link>
          </div>
          {audit_logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada aksi operator tercatat untuk company ini.</p>
          ) : (
            <div>
              {audit_logs.map((ev) => (
                <div key={ev.id} className="flex items-start justify-between gap-3 py-3 border-b border-border/50 last:border-0">
                  <div>
                    <p className="text-sm text-foreground font-mono">{ev.action}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{ev.reason}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <StatusPill label={ev.outcome} tone={ev.outcome === 'ok' ? 'success' : 'warning'} className="text-[10px]" />
                    <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                      {safeFormat(ev.created_at, 'd MMM yyyy, HH:mm')}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  // Legacy DB read-only fallback
  const db = createAdminClient()

  const { data: tenant, error: tenantErr } = await db
    .from('tenants')
    .select(
      'id, name, slug, platform, status, plan_tier, owner_user_id, linked_tenant_id, trial_ends_at, created_at',
    )
    .eq('id', id)
    .maybeSingle()

  if (tenantErr) {
    console.error('[TenantDetailPage] Query tenant error:', tenantErr.message)
  }
  if (!tenant) notFound()

  let owner: Owner = null
  let subscription: Sub = null
  let plan: Plan = null
  let members: Member[] = []
  let events: Event[] = []
  let invoices: InvoiceRow[] = []
  let memberUsers: Record<string, { full_name: string; email: string }> = {}
  let fetchError: string | null = null

  try {
    const [
      { data: ownerData },
      { data: subData },
      { data: membersData },
      { data: eventsData },
      invoicesRes,
    ] = await Promise.all([
      (tenant as Tenant).owner_user_id
        ? db
            .from('users')
            .select('full_name, email, phone')
            .eq('id', (tenant as Tenant).owner_user_id!)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),

      db
        .from('tenant_subscriptions')
        .select('status, current_period_start, current_period_end, plan_id')
        .eq('tenant_id', id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),

      db
        .from('tenant_members')
        .select('user_id, role, joined_at')
        .eq('tenant_id', id)
        .order('joined_at', { ascending: false }),

      db
        .from('subscription_events')
        .select('id, event_type, created_at')
        .eq('tenant_id', id)
        .order('created_at', { ascending: false })
        .limit(20),

      db
        .from('subscription_invoices')
        .select('id, period, amount, status, gateway_ref, gateway_mode, payment_url, midtrans_order_id, redirect_url, payment_type, created_at')
        .eq('tenant_id', id)
        .order('created_at', { ascending: false })
        .limit(10),
    ])

    owner = ownerData as Owner
    subscription = subData as Sub
    members = (membersData ?? []) as Member[]
    events = (eventsData ?? []) as Event[]

    if (invoicesRes.error) {
      const fallback = await db
        .from('subscription_invoices')
        .select('id, period, amount, status, midtrans_order_id, redirect_url, payment_type, created_at')
        .eq('tenant_id', id)
        .order('created_at', { ascending: false })
        .limit(10)
      invoices = (fallback.data ?? []) as unknown as InvoiceRow[]
    } else {
      invoices = (invoicesRes.data ?? []) as unknown as InvoiceRow[]
    }

    if (subscription?.plan_id) {
      const { data: planData } = await db
        .from('subscription_plans')
        .select('tier_display_name, price_monthly')
        .eq('id', subscription.plan_id)
        .maybeSingle()
      plan = planData
    }

    const memberUserIds = members.map((m) => m.user_id).filter(Boolean)
    if (memberUserIds.length > 0) {
      const { data: mu } = await db
        .from('users')
        .select('id, full_name, email')
        .in('id', memberUserIds)
      if (mu) {
        memberUsers = Object.fromEntries((mu as UserRow[]).map((u) => [u.id, u]))
      }
    }
  } catch (err) {
    console.error('[TenantDetailPage] Data fetch error:', err)
    fetchError = err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat data.'
  }

  const t = tenant as Tenant
  const trialEndsAt = t.trial_ends_at
  const now = new Date()
  const daysLeft = trialEndsAt
    ? Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / 86_400_000)
    : null
  const tenantStatus = getStatusMeta(TENANT_STATUS_META, t.status)
  const subStatus = subscription ? getStatusMeta(TENANT_STATUS_META, subscription.status) : null
  const portalLabel = getPlatformLabel(t.platform)

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <Link
          href="/dashboard/tenants"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
        >
          <ArrowLeft size={14} /> Kembali ke daftar tenant
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{t.name}</h1>
            <p className="text-sm text-muted-foreground mt-0.5 font-mono">{t.slug}.webzoka.com</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {isActivePlatform(t.platform) ? (
              <SyncPortalButton tenantId={t.id} platformLabel={portalLabel} />
            ) : null}
            <StatusPill label={tenantStatus.label} tone={tenantStatus.tone} dot />
          </div>
        </div>
      </div>

      {fetchError && (
        <div className="flex items-start gap-3 bg-destructive/10 border border-destructive/30 rounded-xl p-4">
          <AlertTriangle size={15} className="text-destructive flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-destructive">Sebagian data gagal dimuat</p>
            <p className="text-xs text-destructive/80 mt-0.5 font-mono">{fetchError}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
            <Building2 size={14} /> Informasi Tenant
          </div>
          <div className="space-y-3 text-sm">
            <Row label="Portal" value={portalLabel} />
            <Row label="Plan" value={t.plan_tier ?? '-'} capitalize />
            <Row label="Dibuat" value={safeFormat(t.created_at, 'd MMM yyyy')} />
            {trialEndsAt && (
              <Row
                label="Trial berakhir"
                value={`${safeFormat(trialEndsAt, 'd MMM yyyy')}${
                  daysLeft !== null
                    ? ` (${daysLeft > 0 ? `${daysLeft} hari lagi` : 'sudah berakhir'})`
                    : ''
                }`}
                highlight={daysLeft !== null && daysLeft <= 3}
              />
            )}
            {!!t.linked_tenant_id && (
              <Row label="Linked Tenant" value={t.linked_tenant_id} mono />
            )}
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
            <User size={14} /> Owner
          </div>
          {owner ? (
            <div className="space-y-3 text-sm">
              <Row label="Nama" value={owner.full_name ?? '-'} />
              <Row label="Email" value={owner.email ?? '-'} mono />
              <Row label="WA" value={owner.phone ?? '-'} mono />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Data owner tidak ditemukan.</p>
          )}
        </div>

        <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
            <CreditCard size={14} /> Subscription
          </div>
          {subscription ? (
            <div className="space-y-3 text-sm">
              <Row label="Plan" value={plan?.tier_display_name ?? '-'} />
              <Row
                label="Harga"
                value={plan ? `${formatRupiah(plan.price_monthly)}/bln` : '-'}
              />
              <div className="flex justify-between items-center gap-4">
                <span className="text-muted-foreground flex-shrink-0">Status</span>
                {subStatus ? (
                  <StatusPill label={subStatus.label} tone={subStatus.tone} dot />
                ) : (
                  <span className="text-foreground">-</span>
                )}
              </div>
              <Row label="Mulai" value={safeFormat(subscription.current_period_start, 'd MMM yyyy')} />
              {subscription.current_period_end ? (
                <Row
                  label="Berakhir"
                  value={safeFormat(subscription.current_period_end, 'd MMM yyyy')}
                />
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada subscription.</p>
          )}
        </div>

        <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
            <Users size={14} /> Members ({members.length})
          </div>
          <div className="space-y-0">
            {members.length === 0 ? (
              <p className="text-sm text-muted-foreground">Tidak ada members.</p>
            ) : (
              members.map((m) => {
                const u = memberUsers[m.user_id]
                return (
                  <div
                    key={m.user_id}
                    className="flex items-center justify-between py-2 border-b border-border/60 last:border-0"
                  >
                    <div>
                      <p className="text-sm text-foreground">{u?.full_name ?? '-'}</p>
                      <p className="text-xs text-muted-foreground font-mono">{u?.email ?? '-'}</p>
                    </div>
                    <span className="text-xs text-muted-foreground capitalize">{m.role}</span>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl p-5 shadow-xs">
        <p className="text-sm font-medium text-foreground">Pengelolaan Langganan &amp; Pembayaran</p>
        <p className="text-xs text-muted-foreground mt-1">
          Pembelian, perubahan paket, dan pembayaran pelanggan dikelola melalui Customer Hub
          (<code className="font-mono">hub.webzoka.com</code>).
        </p>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
            <ReceiptText size={14} /> Riwayat Invoice ({invoices.length})
          </div>
          <Link
            href="/dashboard/subscriptions?tab=invoices"
            className="text-xs font-medium text-primary hover:underline"
          >
            Semua invoice
          </Link>
        </div>
        {invoices.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">
            Belum ada invoice untuk tenant ini.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[620px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-2.5 text-left font-medium">Order Ref</th>
                  <th className="px-4 py-2.5 text-left font-medium">Periode</th>
                  <th className="px-4 py-2.5 text-right font-medium">Nominal</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const statusMeta = getStatusMeta(INVOICE_STATUS_META, inv.status)
                  return (
                    <tr
                      key={inv.id}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs text-foreground">{resolveInvoiceRef(inv)}</p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {safeFormat(inv.created_at, 'd MMM yyyy HH:mm')}
                          {inv.payment_type ? ` · ${inv.payment_type}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {inv.period === 'yearly' ? 'Tahunan' : 'Bulanan'}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                        {formatRupiah(inv.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <InvoiceActions
                          invoiceId={inv.id}
                          status={inv.status}
                          paymentUrl={resolveInvoicePaymentUrl(inv)}
                          compact
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-card border border-border rounded-xl p-5 space-y-4 shadow-xs">
        <div className="flex items-center gap-2 text-muted-foreground text-sm font-medium">
          <Clock size={14} /> Riwayat Aktivitas
        </div>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada aktivitas.</p>
        ) : (
          <div>
            {events.map((ev) => (
              <div
                key={ev.id}
                className="flex items-start gap-3 py-3 border-b border-border/50 last:border-0"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-primary/70 mt-2 flex-shrink-0" />
                <div>
                  <p className="text-sm text-foreground">
                    {EVENT_LABEL[ev.event_type] ?? ev.event_type}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                    {safeFormat(ev.created_at, 'd MMM yyyy, HH:mm')}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function Row({
  label,
  value,
  capitalize,
  mono,
  highlight,
}: {
  label: string
  value: string
  capitalize?: boolean
  mono?: boolean
  highlight?: boolean
}) {
  return (
    <div className="flex justify-between items-start gap-4">
      <span className="text-muted-foreground flex-shrink-0">{label}</span>
      <span
        className={`text-right break-all tabular-nums ${capitalize ? 'capitalize' : ''} ${
          mono ? 'font-mono text-xs' : ''
        } ${highlight ? 'text-destructive font-medium' : 'text-foreground'}`}
      >
        {value}
      </span>
    </div>
  )
}
