import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { Activity, ExternalLink, Webhook } from 'lucide-react'
import {
  ONBOARDING_STATUS_META,
  StatusPill,
  getStatusMeta,
} from '@/components/dashboard/StatusPill'

export const dynamic = 'force-dynamic'

interface SearchParams {
  tab?: string
}

type WebhookLogRow = {
  id: string
  provider: string
  external_ref: string | null
  event_type: string | null
  http_status: number | null
  signature_valid: boolean
  error_message: string | null
  processed_at: string
}

type OnboardingRow = {
  id: string
  business_name: string
  owner_email: string
  source: string
  status: string
  attempt_count: number
  last_error_code: string | null
  updated_at: string
}

export default async function OpsMonitorPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const activeTab = params.tab === 'onboarding' ? 'onboarding' : 'callbacks'

  const db = createAdminClient()

  let webhookLogs: WebhookLogRow[] = []
  let webhookMissing = false
  let onboardingRows: OnboardingRow[] = []

  if (activeTab === 'callbacks') {
    const { data, error } = await db
      .from('webhook_logs')
      .select('id, provider, external_ref, event_type, http_status, signature_valid, error_message, processed_at')
      .order('processed_at', { ascending: false })
      .limit(100)
    if (error) {
      webhookMissing = true
    } else {
      webhookLogs = (data ?? []) as WebhookLogRow[]
    }
  } else {
    const { data } = await db
      .from('customer_onboarding')
      .select('id, business_name, owner_email, source, status, attempt_count, last_error_code, updated_at')
      .order('updated_at', { ascending: false })
      .limit(100)
    onboardingRows = (data ?? []) as OnboardingRow[]
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Sync &amp; Callback Log
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Observability callback Duitku dan status provisioning onboarding Stock
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1 w-fit">
          <Link
            href="/dashboard/ops"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'callbacks'
                ? 'bg-card text-foreground shadow-xs border border-border'
                : 'text-muted-foreground hover:text-foreground border border-transparent'
            }`}
          >
            <Webhook size={13} /> Callback Duitku
          </Link>
          <Link
            href="/dashboard/ops?tab=onboarding"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'onboarding'
                ? 'bg-card text-foreground shadow-xs border border-border'
                : 'text-muted-foreground hover:text-foreground border border-transparent'
            }`}
          >
            <Activity size={13} /> Provisioning Stock
          </Link>
        </div>
      </div>

      {activeTab === 'callbacks' ? (
        webhookMissing ? (
          <div className="rounded-xl border border-amber-500/25 bg-[#fff6e9] dark:bg-amber-950/30 px-4 py-4 text-sm text-[#8a591c] dark:text-amber-300">
            Tabel <code className="font-mono">webhook_logs</code> belum ada di Core DB. Jalankan
            migrasi <code className="font-mono">20261229230000_billing_duitku_gateway.sql</code>{' '}
            di Supabase SQL Editor untuk mulai merekam setiap callback Duitku.
          </div>
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[760px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-3 text-left font-medium">Waktu</th>
                    <th className="px-4 py-3 text-left font-medium">Order Ref</th>
                    <th className="px-4 py-3 text-left font-medium">Event</th>
                    <th className="px-4 py-3 text-left font-medium">Signature</th>
                    <th className="px-4 py-3 text-left font-medium">HTTP</th>
                    <th className="px-4 py-3 text-left font-medium">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {webhookLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {format(new Date(log.processed_at), 'd MMM yyyy HH:mm:ss', {
                          locale: localeId,
                        })}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">
                        {log.external_ref ?? '-'}
                      </td>
                      <td className="px-4 py-3 text-xs text-foreground/90 font-mono">
                        {log.event_type ?? '-'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill
                          label={log.signature_valid ? 'Valid' : 'Invalid'}
                          tone={log.signature_valid ? 'success' : 'danger'}
                          dot
                          className="text-[11px]"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                        {log.http_status ?? '-'}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground max-w-[260px] truncate">
                        {log.error_message ?? 'OK'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {webhookLogs.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center px-4">
                <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                  <Webhook size={26} className="text-muted-foreground/60" />
                </div>
                <p className="text-base font-medium text-foreground">Belum ada callback Duitku</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                  Setiap notifikasi pembayaran yang masuk ke{' '}
                  <code className="font-mono text-xs">/api/billing/callback/duitku</code> akan tercatat di sini.
                </p>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[740px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                  <th className="px-4 py-3 text-left font-medium">Bisnis</th>
                  <th className="px-4 py-3 text-left font-medium">Sumber</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Percobaan</th>
                  <th className="px-4 py-3 text-left font-medium">Error</th>
                  <th className="px-4 py-3 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {onboardingRows.map((row) => {
                  const statusMeta = getStatusMeta(ONBOARDING_STATUS_META, row.status)
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{row.business_name}</p>
                        <p className="text-xs text-muted-foreground">{row.owner_email}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground capitalize">
                        {row.source.replaceAll('_', ' ')}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted-foreground tabular-nums">
                        {row.attempt_count}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground max-w-[200px] truncate">
                        {row.last_error_code ?? '-'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/dashboard/customers/onboarding/${row.id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          Detail <ExternalLink size={11} />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {onboardingRows.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center px-4">
              <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
                <Activity size={26} className="text-muted-foreground/60" />
              </div>
              <p className="text-base font-medium text-foreground">Belum ada data onboarding</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                Status setup akun Portal Business (Stock) akan muncul di sini.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
