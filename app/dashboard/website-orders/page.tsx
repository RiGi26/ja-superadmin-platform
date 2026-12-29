import { createWebsiteBuilderClient } from '@/lib/supabase/websitebuilder'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { MessageCircle, Globe, Sparkles, CheckCircle2 } from 'lucide-react'
import { ORDER_STATUS_META, StatusPill, getStatusMeta } from '@/components/dashboard/StatusPill'

interface Order {
  id: string
  created_at: string
  nama_usaha: string
  nama_perusahaan: string
  nomor_wa: string
  domain: string
  type: 'new' | 'upgrade'
  selected_addons: string[]
  total_estimasi: number
  status: string
}

export default async function WebsiteOrdersPage() {
  // Orders ada di project Website Builder (DB terpisah), bukan Core DB.
  const db = createWebsiteBuilderClient()
  const notConfigured = !db
  const { data: orders } = db
    ? await db.from('orders').select('*').order('created_at', { ascending: false })
    : { data: null }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Website Builder Orders
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5 tabular-nums">
          {(orders ?? []).length} pesanan website &amp; upgrade fitur
        </p>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[780px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                <th className="px-4 py-3 text-left font-medium">Customer / Domain</th>
                <th className="px-4 py-3 text-left font-medium">Tipe</th>
                <th className="px-4 py-3 text-left font-medium">Fitur / Add-ons</th>
                <th className="px-4 py-3 text-right font-medium">Nilai</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-left font-medium">Masuk</th>
                <th className="px-4 py-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {((orders as Order[]) ?? []).map((order) => {
                const statusMeta = getStatusMeta(ORDER_STATUS_META, order.status)
                return (
                  <tr
                    key={order.id}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">
                        {order.nama_perusahaan || order.nama_usaha || 'Individual'}
                      </p>
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                        <Globe size={11} /> {order.domain || 'Belum ada domain'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      {order.type === 'upgrade' ? (
                        <StatusPill
                          label="Upgrade"
                          tone="info"
                          className="text-[11px]"
                        />
                      ) : (
                        <StatusPill
                          label="New Project"
                          tone="neutral"
                          className="text-[11px]"
                        />
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1 max-w-[220px]">
                        {(order.selected_addons ?? []).map((addon) => (
                          <span
                            key={addon}
                            className="inline-flex items-center gap-1 text-[11px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground border border-border/70"
                          >
                            {order.type === 'upgrade' ? <Sparkles size={10} /> : null}
                            {addon}
                          </span>
                        ))}
                        {(order.selected_addons ?? []).length === 0 && (
                          <span className="text-xs text-muted-foreground italic">Basic Only</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                      Rp {order.total_estimasi?.toLocaleString('id-ID')}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill label={statusMeta.label} tone={statusMeta.tone} dot />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {format(new Date(order.created_at), 'd MMM HH:mm', { locale: localeId })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        {order.nomor_wa && (
                          <a
                            href={`https://wa.me/${order.nomor_wa.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-8 h-8 rounded-md bg-[#edf7f0] text-[#275b45] dark:bg-emerald-950/70 dark:text-emerald-300 flex items-center justify-center hover:opacity-80 transition-opacity"
                            title="Chat via WhatsApp"
                          >
                            <MessageCircle size={14} />
                          </a>
                        )}
                        <span
                          className="w-8 h-8 rounded-md bg-secondary text-accent-foreground flex items-center justify-center opacity-70"
                          title="Status pesanan"
                        >
                          <CheckCircle2 size={14} />
                        </span>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {(orders ?? []).length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center px-4">
            <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
              <Globe size={30} className="text-muted-foreground/60" />
            </div>
            {notConfigured ? (
              <>
                <p className="text-base font-medium text-foreground">
                  Koneksi Website Builder belum dikonfigurasi
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  Set <code className="text-xs">WB_SUPABASE_URL</code> dan{' '}
                  <code className="text-xs">WB_SUPABASE_SERVICE_ROLE_KEY</code> di environment.
                </p>
              </>
            ) : (
              <>
                <p className="text-base font-medium text-foreground">Tidak ada pesanan website</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Data pesanan dari website builder akan muncul di sini.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
