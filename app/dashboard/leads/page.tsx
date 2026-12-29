import { createAdminClient } from '@/lib/supabase/admin'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { MessageCircle, PlusCircle, Users } from 'lucide-react'
import Link from 'next/link'
import type { Lead } from '@/types/lead'
import { LEAD_STATUS_META, StatusPill, getStatusMeta } from '@/components/dashboard/StatusPill'
import {
  getPlatformMeta,
  getPlatformShortLabel,
  isActivePlatform,
} from '@/lib/dashboard-platforms'

interface SearchParams { status?: string }

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const statusFilter = params.status ?? ''

  const db = createAdminClient()
  let query = db
    .from('leads')
    .select('*')
    .order('created_at', { ascending: false })

  if (statusFilter) query = query.eq('status', statusFilter)

  const { data: leads } = await query

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Leads</h1>
        <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
          {(leads ?? []).length} leads
        </p>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2 flex-wrap">
        {['', 'new', 'contacted', 'converted', 'rejected'].map((s) => (
          <Link
            key={s || 'all'}
            href={s ? `?status=${s}` : '/dashboard/leads'}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              statusFilter === s
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/25'
            }`}
          >
            {s ? getStatusMeta(LEAD_STATUS_META, s).label : 'Semua'}
          </Link>
        ))}
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-4 py-3 text-left font-medium">Nama / Bisnis</th>
                <th className="px-4 py-3 text-left font-medium">Portal Minat</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-left font-medium">Masuk</th>
                <th className="px-4 py-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {(leads ?? []).map((lead: Lead) => {
                const statusMeta = getStatusMeta(LEAD_STATUS_META, lead.status)
                const activeInterest = (lead.platforms ?? []).filter((p) => isActivePlatform(p))
                return (
                  <tr
                    key={lead.id}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{lead.name}</p>
                      <p className="text-xs text-muted-foreground">{lead.email}</p>
                      {lead.business_name && (
                        <p className="text-xs text-muted-foreground mt-0.5">{lead.business_name}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {activeInterest.length > 0 ? (
                          activeInterest.map((p) => (
                            <StatusPill
                              key={p}
                              label={getPlatformShortLabel(p)}
                              tone={getPlatformMeta(p)?.tone ?? 'neutral'}
                              className="text-[11px]"
                            />
                          ))
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {format(new Date(lead.created_at), 'd MMM yyyy', { locale: localeId })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-3">
                        {lead.phone_wa && (
                          <a
                            href={`https://wa.me/${lead.phone_wa.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#275b45] hover:opacity-80 dark:text-emerald-400 transition-opacity"
                            title="Chat via WhatsApp"
                          >
                            <MessageCircle size={16} />
                          </a>
                        )}
                        {lead.status !== 'converted' && (
                          <Link
                            href={`/dashboard/tenants/new?lead_id=${lead.id}&name=${encodeURIComponent(
                              lead.business_name ?? lead.name,
                            )}&email=${encodeURIComponent(lead.email)}`}
                            className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
                          >
                            <PlusCircle size={13} /> Convert LMS
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {(leads ?? []).length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center mb-4">
              <Users size={26} className="text-muted-foreground/60" />
            </div>
            <p className="text-base font-medium text-foreground">Tidak ada data ditemukan</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              Belum ada data leads yang tersedia saat ini.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
