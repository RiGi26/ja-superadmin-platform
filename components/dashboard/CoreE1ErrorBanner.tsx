import { AlertTriangle } from 'lucide-react'

export function CoreE1ErrorBanner({
  error,
  missingRpc,
}: {
  error: string
  missingRpc: boolean
}) {
  return (
    <div className="rounded-xl border border-amber-500/30 bg-[#fff6e9] dark:bg-amber-950/30 px-4 py-4 text-sm text-[#8a591c] dark:text-amber-300 flex items-start gap-3">
      <AlertTriangle size={16} className="shrink-0 mt-0.5" />
      <div className="space-y-1 min-w-0">
        <p className="font-semibold">
          {missingRpc
            ? 'RPC Superadmin Core E1 belum terpasang'
            : 'Gagal memuat data dari Core E1'}
        </p>
        <p className="text-xs opacity-90 break-words">
          {missingRpc
            ? 'Terapkan migrasi aditif supabase/migrations/core_e1/20261230160000_superadmin_ops_read_plane.sql ke Core E1 (mcvekinhgcqygfddyifs) dan daftarkan operator di superadmin_ops_private.operators.'
            : error}
        </p>
      </div>
    </div>
  )
}
