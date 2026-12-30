import Link from 'next/link'
import { requireSuperadminPage } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  isCoreE1Mode,
  readCoreE1Companies,
  readCoreE1Invoices,
  readCoreE1InvoicesV2,
  readCoreE1Subscriptions,
} from '@/lib/superadmin-e1-read'
import { normalizeDuitkuStockOrderRef } from '@/lib/superadmin-hub-bridge'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { OpsActionDialog } from '@/components/dashboard/OpsActionDialog'
import { format, differenceInDays } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { CreditCard, ReceiptText, Search } from 'lucide-react'
import {
  INVOICE_STATUS_META,
  StatusPill,
  TENANT_STATUS_META,
  getStatusMeta,
} from '@/components/dashboard/StatusPill'
import { InvoiceActions } from '@/components/dashboard/InvoiceActions'
import {
  formatRupiah,
  resolveInvoicePaymentUrl,
  resolveInvoiceRef,
  resolveSubscriptionEndDate,
} from '@/lib/dashboard-billing'
import {
  ACTIVE_PLATFORM_KEYS,
  getPlatformMeta,
  getPlatformShortLabel,
} from '@/lib/dashboard-platforms'

interface SearchParams {
  tab?: string
  status?: string
  product?: string
  mode?: string
  q?: string
  page?: string
}

type InvoiceListRow = {
  id: string
  tenant_id: string
  period: string
  amount: number
  status: string
  provider?: string | null
  gateway_ref?: string | null
  gateway_mode?: string | null
  payment_url?: string | null
  midtrans_order_id?: string | null
  redirect_url?: string | null
  payment_type?: string | null
  paid_at?: string | null
  created_at: string
  tenant: { name?: string; platform?: string; slug?: string } | null
  plan: { tier_display_name?: string } | null
}

function safeFormat(date: string | null | undefined, fmt: string): string {
  if (!date) return '-'
  const d = new Date(date)
  if (isNaN(d.getTime())) return '-'
  return format(d, fmt, { locale: localeId })
}

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const session = await requireSuperadminPage()
  const params = await searchParams
  const activeTab = params.tab === 'invoices' ? 'invoices' : 'subscriptions'
  const statusFilter = (params.status ?? '').trim()
  const productFilter = params.product === 'stock' || params.product === 'lms' ? params.product : ''
  const modeFilter = params.mode === 'sandbox' || params.mode === 'production' ? params.mode : ''
  const qFilter = (params.q ?? '').trim()
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1)
  const pageSize = 25
  const canWrite = session.role === 'superadmin'

  const buildUrl = (overrides: Record<string, string>) => {
    const merged = {
      tab: activeTab === 'invoices' ? 'invoices' : '',
      status: statusFilter,
      product: productFilter,
      mode: modeFilter,
      q: qFilter,
      page: String(page),
      ...overrides,
    }
    const qs = Object.entries(merged)
      .filter(([k, v]) => v && !(k === 'page' && v === '1'))
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
    return `/dashboard/subscriptions${qs ? `?${qs}` : ''}`
  }

  if (isCoreE1Mode()) {
    const now = new Date()

    if (activeTab === 'invoices') {
      const v2 = await readCoreE1InvoicesV2(session.userId, {
        product: productFilter,
        status: statusFilter,
        mode: modeFilter,
        search: qFilter,
        page,
        pageSize,
      })

      const fallback = !v2.ok && v2.missingRpc
        ? await readCoreE1Invoices(session.userId, {
            product: productFilter,
            status: statusFilter,
            page,
            pageSize,
          })
        : null

      const ok = v2.ok || Boolean(fallback?.ok)
      const items = v2.ok ? v2.data.items : fallback?.ok ? fallback.data.items : []
      const total = v2.ok ? v2.data.total : fallback?.ok ? fallback.data.total : 0
      const summary = v2.ok ? v2.data.summary : null
      const totalPages = Math.max(1, Math.ceil(total / pageSize))

      return (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  Subscriptions &amp; Invoices
                </h1>
                <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
              </div>
              <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
                {ok ? `${total} invoice · Business & Learn Pilot` : 'Core E1 Invoices'}
              </p>
            </div>
            <TabSwitcher activeTab={activeTab} />
          </div>

          {!ok ? (
            <CoreE1ErrorBanner
              error={v2.ok ? '' : v2.error}
              missingRpc={v2.ok ? false : v2.missingRpc}
            />
          ) : (
            <>
              {summary ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Lunas Produksi
                    </p>
                    <p className="text-xl font-bold text-foreground tabular-nums mt-1">
                      {formatRupiah(summary.prod_paid_amount)}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                      {summary.prod_paid_count} transaksi nyata
                    </p>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Lunas Sandbox
                    </p>
                    <p className="text-xl font-bold text-foreground tabular-nums mt-1">
                      {formatRupiah(summary.sandbox_paid_amount)}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                      {summary.sandbox_paid_count} uji coba
                    </p>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Menunggu Bayar
                    </p>
                    <p className="text-xl font-bold text-foreground tabular-nums mt-1">
                      {summary.pending_count}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">Perlu pantau / reconcile</p>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Gagal / Expired
                    </p>
                    <p className="text-xl font-bold text-foreground tabular-nums mt-1">
                      {summary.failed_count}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">Sepanjang waktu</p>
                  </div>
                </div>
              ) : null}

              <form method="GET" action="/dashboard/subscriptions" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <input type="hidden" name="tab" value="invoices" />
                <div className="relative lg:col-span-2">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    name="q"
                    defaultValue={qFilter}
                    placeholder="Cari order ref, nama company, UUID…"
                    aria-label="Cari invoice"
                    className="w-full min-h-11 sm:min-h-9 rounded-lg border border-input bg-card pl-9 pr-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground"
                  />
                </div>
                <select
                  name="product"
                  defaultValue={productFilter}
                  aria-label="Filter produk"
                  className="min-h-11 sm:min-h-9 rounded-lg border border-input bg-card px-3 text-base sm:text-sm text-foreground"
                >
                  <option value="">Semua Produk</option>
                  <option value="stock">Business (Stock)</option>
                  <option value="lms">Learn (LMS)</option>
                </select>
                <select
                  name="status"
                  defaultValue={statusFilter}
                  aria-label="Filter status invoice"
                  className="min-h-11 sm:min-h-9 rounded-lg border border-input bg-card px-3 text-base sm:text-sm text-foreground"
                >
                  <option value="">Semua Status</option>
                  {['paid', 'awaiting_payment', 'unpaid', 'failed', 'expired'].map((s) => (
                    <option key={s} value={s}>{getStatusMeta(INVOICE_STATUS_META, s).label}</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <select
                    name="mode"
                    defaultValue={modeFilter}
                    aria-label="Filter mode pembayaran"
                    className="min-h-11 sm:min-h-9 flex-1 rounded-lg border border-input bg-card px-2.5 text-base sm:text-sm text-foreground"
                  >
                    <option value="">Mode</option>
                    <option value="sandbox">Sandbox</option>
                    <option value="production">Produksi</option>
                  </select>
                  <button
                    type="submit"
                    className="min-h-11 sm:min-h-9 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 shrink-0"
                  >
                    Filter
                  </button>
                </div>
              </form>

              <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
                {/* Mobile stacked cards */}
                <div className="divide-y divide-border/60 md:hidden">
                  {items.map((inv) => {
                    const st = getStatusMeta(INVOICE_STATUS_META, inv.status)
                    const pm = getPlatformMeta(inv.product)
                    const canReconcile =
                      inv.product === 'stock' &&
                      (inv.status === 'awaiting_payment' || inv.status === 'unpaid') &&
                      inv.order_ref &&
                      Boolean(normalizeDuitkuStockOrderRef(inv.order_ref))
                    return (
                      <div key={`${inv.product}-${inv.id}`} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {inv.company_id ? (
                              <Link href={`/dashboard/tenants/${inv.company_id}`} className="font-medium text-sm text-foreground hover:text-primary">
                                {inv.company_name ?? 'Company'}
                              </Link>
                            ) : (
                              <span className="font-medium text-sm text-foreground">{inv.company_name ?? '-'}</span>
                            )}
                            <p className="font-mono text-[11px] text-muted-foreground break-all mt-0.5">
                              {inv.order_ref ?? inv.id.slice(0, 12)}
                            </p>
                          </div>
                          <StatusPill label={st.label} tone={st.tone} dot />
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <StatusPill label={getPlatformShortLabel(inv.product)} tone={pm?.tone ?? 'neutral'} className="text-[10px]" />
                          {inv.mode ? (
                            <StatusPill
                              label={inv.mode}
                              tone={inv.mode === 'production' ? 'success' : 'warning'}
                              className="text-[10px] font-mono"
                            />
                          ) : null}
                          <span className="text-xs text-muted-foreground">{inv.plan_name ?? '-'}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <p className="font-semibold text-sm text-foreground tabular-nums">
                            {formatRupiah(inv.amount)}
                          </p>
                          <div className="inline-flex items-center gap-1.5">
                            <InvoiceActions invoiceId={inv.id} status={inv.status} paymentUrl={inv.payment_url} compact />
                            {canReconcile ? (
                              <OpsActionDialog
                                action={{
                                  kind: 'reconcile_duitku_invoice',
                                  orderRef: inv.order_ref!,
                                  invoiceId: inv.id,
                                  targetLabel: `${inv.order_ref} · ${formatRupiah(inv.amount)}`,
                                }}
                                mfaVerified={session.mfaVerified}
                                canWrite={canWrite}
                                compact
                              />
                            ) : null}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm min-w-[780px]">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                        <th className="px-4 py-3 text-left font-medium">Company &amp; Produk</th>
                        <th className="px-4 py-3 text-left font-medium">Order Ref</th>
                        <th className="px-4 py-3 text-left font-medium">Paket &amp; Mode</th>
                        <th className="px-4 py-3 text-right font-medium">Nominal</th>
                        <th className="px-4 py-3 text-left font-medium">Status</th>
                        <th className="px-4 py-3 text-right font-medium">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((inv) => {
                        const st = getStatusMeta(INVOICE_STATUS_META, inv.status)
                        const pm = getPlatformMeta(inv.product)
                        const canReconcile =
                          inv.product === 'stock' &&
                          (inv.status === 'awaiting_payment' || inv.status === 'unpaid') &&
                          inv.order_ref &&
                          Boolean(normalizeDuitkuStockOrderRef(inv.order_ref))
                        return (
                          <tr key={`${inv.product}-${inv.id}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                            <td className="px-4 py-3">
                              {inv.company_id ? (
                                <Link href={`/dashboard/tenants/${inv.company_id}`} className="font-medium text-foreground hover:text-primary">
                                  {inv.company_name ?? 'Company'}
                                </Link>
                              ) : (
                                <span className="font-medium text-foreground">{inv.company_name ?? '-'}</span>
                              )}
                              <div className="mt-1">
                                <StatusPill label={getPlatformShortLabel(inv.product)} tone={pm?.tone ?? 'neutral'} className="text-[10px] px-1.5 py-0" />
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs text-foreground">{inv.order_ref ?? inv.id.slice(0, 8)}</p>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {safeFormat(inv.created_at, 'd MMM yyyy HH:mm')}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-xs">
                              <p className="text-foreground">{inv.plan_name ?? '-'}</p>
                              {inv.mode ? (
                                <span className="font-mono text-[11px] text-muted-foreground">{inv.mode}</span>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                              {formatRupiah(inv.amount)}
                            </td>
                            <td className="px-4 py-3">
                              <StatusPill label={st.label} tone={st.tone} dot />
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                <InvoiceActions invoiceId={inv.id} status={inv.status} paymentUrl={inv.payment_url} compact />
                                {canReconcile ? (
                                  <OpsActionDialog
                                    action={{
                                      kind: 'reconcile_duitku_invoice',
                                      orderRef: inv.order_ref!,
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
                {items.length === 0 && (
                  <p className="py-12 text-center text-sm text-muted-foreground">Tidak ada invoice ditemukan.</p>
                )}
              </div>

              {totalPages > 1 ? (
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  <span className="tabular-nums">Halaman {page} dari {totalPages}</span>
                  <div className="flex gap-2">
                    {page > 1 ? (
                      <Link
                        href={buildUrl({ page: String(page - 1) })}
                        className="px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center rounded-lg bg-card border border-border text-foreground hover:bg-muted text-xs font-medium"
                      >
                        Sebelumnya
                      </Link>
                    ) : null}
                    {page < totalPages ? (
                      <Link
                        href={buildUrl({ page: String(page + 1) })}
                        className="px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center rounded-lg bg-card border border-border text-foreground hover:bg-muted text-xs font-medium"
                      >
                        Berikutnya
                      </Link>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      )
    }

    // Subscriptions tab: BOTH Business + Learn Pilot (with graceful fallback to v1 companies list).
    const subRes = await readCoreE1Subscriptions(session.userId, {
      product: productFilter,
      status: statusFilter,
      page,
      pageSize,
    })

    const fallbackComp = !subRes.ok && subRes.missingRpc
      ? await readCoreE1Companies(session.userId, { product: 'stock', page, pageSize })
      : null

    const ok = subRes.ok || Boolean(fallbackComp?.ok)
    const subRows = subRes.ok
      ? subRes.data.items
      : fallbackComp?.ok
        ? fallbackComp.data.items
            .filter((c) => !statusFilter || c.stock_sub_status === statusFilter)
            .map((c) => ({
              company_id: c.company_id,
              display_name: c.display_name,
              owner_email: c.owner_email,
              product: 'stock',
              plan_name: c.stock_plan_name ?? '-',
              sub_status: c.stock_sub_status ?? '-',
              expires_at: c.stock_expires_at,
              scheduled_plan_id: c.stock_scheduled_plan_id,
              delivery_state: c.stock_delivery_state,
            }))
        : []
    const total = subRes.ok ? subRes.data.total : fallbackComp?.ok ? fallbackComp.data.total : 0
    const totalPages = Math.max(1, Math.ceil(total / pageSize))

    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Subscriptions &amp; Invoices
              </h1>
              <StatusPill label="Core E1" tone="success" dot className="text-[11px]" />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
              {total} langganan aktif &amp; riwayat · Business &amp; Learn Pilot
            </p>
          </div>
          <TabSwitcher activeTab={activeTab} />
        </div>

        <div className="flex gap-2 flex-wrap">
          {(['', 'stock', 'lms'] as const).map((p) => (
            <Link
              key={p || 'all-p'}
              href={buildUrl({ product: p, page: '1' })}
              className={`px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center text-xs font-medium rounded-lg border transition-colors ${
                productFilter === p
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {p === '' ? 'Semua Produk' : getPlatformShortLabel(p)}
            </Link>
          ))}
          {['', 'active', 'trial', 'past_due', 'cancelled', 'expired'].map((s) => (
            <Link
              key={s || 'all-s'}
              href={buildUrl({ status: s, page: '1' })}
              className={`px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center text-xs font-medium rounded-lg border transition-colors ${
                statusFilter === s
                  ? 'bg-secondary text-foreground border-primary/40'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {s ? getStatusMeta(TENANT_STATUS_META, s).label : 'Semua Status'}
            </Link>
          ))}
        </div>

        {!ok ? (
          <CoreE1ErrorBanner
            error={subRes.ok ? '' : subRes.error}
            missingRpc={subRes.ok ? false : subRes.missingRpc}
          />
        ) : (
          <>
            <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
              {/* Mobile stacked cards */}
              <div className="divide-y divide-border/60 md:hidden">
                {subRows.map((row) => {
                  const st = getStatusMeta(TENANT_STATUS_META, row.sub_status)
                  const pm = getPlatformMeta(row.product)
                  const days = row.expires_at ? differenceInDays(new Date(row.expires_at), now) : null
                  return (
                    <div key={`${row.company_id}-${row.product}`} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link href={`/dashboard/tenants/${row.company_id}`} className="font-medium text-sm text-foreground hover:text-primary">
                            {row.display_name}
                          </Link>
                          <p className="text-xs font-mono text-muted-foreground break-all">{row.owner_email ?? '-'}</p>
                        </div>
                        <StatusPill label={st.label} tone={st.tone} dot />
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap text-xs">
                        <StatusPill label={getPlatformShortLabel(row.product)} tone={pm?.tone ?? 'neutral'} className="text-[10px]" />
                        <span className="font-medium text-foreground">{row.plan_name}</span>
                        {row.scheduled_plan_id ? (
                          <StatusPill label="Jadwal turun" tone="warning" className="text-[10px]" />
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Berakhir: {safeFormat(row.expires_at, 'd MMM yyyy')}
                        {days !== null ? ` (${days} hr)` : ''} · Delivery: {row.delivery_state ?? '-'}
                      </p>
                    </div>
                  )
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm min-w-[740px]">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                      <th className="px-4 py-3 text-left font-medium">Company</th>
                      <th className="px-4 py-3 text-left font-medium">Produk</th>
                      <th className="px-4 py-3 text-left font-medium">Paket</th>
                      <th className="px-4 py-3 text-left font-medium">Status</th>
                      <th className="px-4 py-3 text-left font-medium">Delivery</th>
                      <th className="px-4 py-3 text-right font-medium">Berakhir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subRows.map((row) => {
                      const st = getStatusMeta(TENANT_STATUS_META, row.sub_status)
                      const pm = getPlatformMeta(row.product)
                      const days = row.expires_at ? differenceInDays(new Date(row.expires_at), now) : null
                      return (
                        <tr key={`${row.company_id}-${row.product}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                          <td className="px-4 py-3">
                            <Link href={`/dashboard/tenants/${row.company_id}`} className="font-medium text-foreground hover:text-primary">
                              {row.display_name}
                            </Link>
                            <p className="text-xs text-muted-foreground font-mono">{row.owner_email ?? '-'}</p>
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill label={getPlatformShortLabel(row.product)} tone={pm?.tone ?? 'neutral'} />
                          </td>
                          <td className="px-4 py-3 text-foreground">
                            {row.plan_name}
                            {row.scheduled_plan_id ? (
                              <span className="ml-2 text-[11px] text-amber-600 dark:text-amber-400">(jadwal turun)</span>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill label={st.label} tone={st.tone} dot />
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill
                              label={row.delivery_state ?? '-'}
                              tone={row.delivery_state === 'active' ? 'success' : row.delivery_state === 'pending' ? 'danger' : 'neutral'}
                            />
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                            {safeFormat(row.expires_at, 'd MMM yyyy')}
                            {days !== null ? ` (${days} hr)` : ''}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {subRows.length === 0 && (
                <p className="py-12 text-center text-sm text-muted-foreground">Belum ada langganan ditemukan.</p>
              )}
            </div>

            {totalPages > 1 ? (
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span className="tabular-nums">Halaman {page} dari {totalPages}</span>
                <div className="flex gap-2">
                  {page > 1 ? (
                    <Link
                      href={buildUrl({ page: String(page - 1) })}
                      className="px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center rounded-lg bg-card border border-border text-foreground hover:bg-muted text-xs font-medium"
                    >
                      Sebelumnya
                    </Link>
                  ) : null}
                  {page < totalPages ? (
                    <Link
                      href={buildUrl({ page: String(page + 1) })}
                      className="px-3 py-2 min-h-10 sm:min-h-8 inline-flex items-center rounded-lg bg-card border border-border text-foreground hover:bg-muted text-xs font-medium"
                    >
                      Berikutnya
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    )
  }

  // Legacy DB fallback
  const db = createAdminClient()
  const now = new Date()

  let subscriptions: Array<Record<string, unknown>> = []
  let invoices: InvoiceListRow[] = []

  if (activeTab === 'invoices') {
    let invQuery = db
      .from('subscription_invoices')
      .select(`
        id, tenant_id, period, amount, status, provider, gateway_ref,
        gateway_mode, payment_url, midtrans_order_id, redirect_url,
        payment_type, paid_at, created_at,
        tenant:tenants!inner(name, platform, slug),
        plan:subscription_plans(tier_display_name)
      `)
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .order('created_at', { ascending: false })
      .limit(100)

    if (statusFilter) invQuery = invQuery.eq('status', statusFilter)

    const { data, error } = await invQuery
    if (error) {
      let fallback = db
        .from('subscription_invoices')
        .select(`
          id, tenant_id, period, amount, status, midtrans_order_id,
          redirect_url, payment_type, paid_at, created_at,
          tenant:tenants!inner(name, platform, slug),
          plan:subscription_plans(tier_display_name)
        `)
        .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
        .order('created_at', { ascending: false })
        .limit(100)
      if (statusFilter) fallback = fallback.eq('status', statusFilter)
      const fbRes = await fallback
      invoices = (fbRes.data ?? []) as unknown as InvoiceListRow[]
    } else {
      invoices = (data ?? []) as unknown as InvoiceListRow[]
    }
  } else {
    let query = db
      .from('tenant_subscriptions')
      .select(`
        id, tenant_id, status, trial_ends_at,
        current_period_end, grace_period_ends_at, cancelled_at,
        tenant:tenants!inner(name, platform, slug),
        plan:subscription_plans(tier_display_name, price_monthly)
      `)
      .in('tenant.platform', [...ACTIVE_PLATFORM_KEYS])
      .order('created_at', { ascending: false })

    if (statusFilter) query = query.eq('status', statusFilter)

    const { data } = await query
    subscriptions = (data ?? []) as Array<Record<string, unknown>>
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Subscriptions &amp; Invoices
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
            {activeTab === 'invoices'
              ? `${invoices.length} invoice · Stock & LMS`
              : `${subscriptions.length} subscription · Stock & LMS`}
          </p>
        </div>
        <TabSwitcher activeTab={activeTab} />
      </div>

      {activeTab === 'subscriptions' ? (
        <>
          <div className="flex gap-2 flex-wrap">
            {['', 'active', 'trial', 'past_due', 'cancelled', 'expired'].map((s) => (
              <Link
                key={s || 'all'}
                href={s ? `/dashboard/subscriptions?status=${s}` : '/dashboard/subscriptions'}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  statusFilter === s
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
                }`}
              >
                {s ? getStatusMeta(TENANT_STATUS_META, s).label : 'Semua'}
              </Link>
            ))}
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[660px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-3 text-left font-medium">Tenant</th>
                    <th className="px-4 py-3 text-left font-medium">Portal</th>
                    <th className="px-4 py-3 text-left font-medium">Plan</th>
                    <th className="px-4 py-3 text-left font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Berakhir</th>
                  </tr>
                </thead>
                <tbody>
                  {subscriptions.map((sub) => {
                    const tenant = sub.tenant as { name?: string; platform?: string } | null
                    const plan = sub.plan as { tier_display_name?: string; price_monthly?: number } | null
                    const endDate = resolveSubscriptionEndDate({
                      status: String(sub.status ?? ''),
                      trial_ends_at: (sub.trial_ends_at as string | null) ?? null,
                      current_period_end: (sub.current_period_end as string | null) ?? null,
                    })
                    const daysLeft = endDate ? differenceInDays(new Date(endDate), now) : null
                    const statusMeta = getStatusMeta(TENANT_STATUS_META, String(sub.status ?? ''))
                    const platformMeta = getPlatformMeta(tenant?.platform)
                    return (
                      <tr
                        key={sub.id as string}
                        className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <Link
                            href={`/dashboard/tenants/${sub.tenant_id as string}`}
                            className="font-medium text-foreground hover:text-primary"
                          >
                            {tenant?.name ?? '-'}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            label={getPlatformShortLabel(tenant?.platform)}
                            tone={platformMeta?.tone ?? 'neutral'}
                          />
                        </td>
                        <td className="px-4 py-3 text-foreground">
                          {plan?.tier_display_name ?? '-'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                          {safeFormat(endDate, 'd MMM yyyy')}
                          {daysLeft !== null ? ` (${daysLeft} hr)` : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {subscriptions.length === 0 && (
              <p className="py-12 text-center text-sm text-muted-foreground">Tidak ada data subscription.</p>
            )}
          </div>
        </>
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[700px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-3 text-left font-medium">Tenant</th>
                  <th className="px-4 py-3 text-left font-medium">Order Ref</th>
                  <th className="px-4 py-3 text-right font-medium">Nominal</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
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
                        <Link
                          href={`/dashboard/tenants/${inv.tenant_id}`}
                          className="font-medium text-foreground hover:text-primary"
                        >
                          {inv.tenant?.name ?? '-'}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">
                        {resolveInvoiceRef(inv)}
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
          {invoices.length === 0 && (
            <p className="py-12 text-center text-sm text-muted-foreground">Tidak ada data invoice.</p>
          )}
        </div>
      )}
    </div>
  )
}

function TabSwitcher({ activeTab }: { activeTab: 'subscriptions' | 'invoices' }) {
  return (
    <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1 w-fit">
      <Link
        href="/dashboard/subscriptions"
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
          activeTab === 'subscriptions'
            ? 'bg-card text-foreground shadow-xs border border-border'
            : 'text-muted-foreground hover:text-foreground border border-transparent'
        }`}
      >
        <CreditCard size={13} /> Langganan
      </Link>
      <Link
        href="/dashboard/subscriptions?tab=invoices"
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
          activeTab === 'invoices'
            ? 'bg-card text-foreground shadow-xs border border-border'
            : 'text-muted-foreground hover:text-foreground border border-transparent'
        }`}
      >
        <ReceiptText size={13} /> Invoices
      </Link>
    </div>
  )
}
