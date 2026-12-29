import { cn } from '@/lib/utils'

export type StatusTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral'

const TONE_CLASSES: Record<StatusTone, string> = {
  success:
    'bg-[#edf7f0] text-[#275b45] border-[#d4e8db] dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800/70',
  info:
    'bg-[#edf4fc] text-[#1f538d] border-[#d4e2f6] dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800/70',
  warning:
    'bg-[#fff6e9] text-[#8a591c] border-[#f3deb8] dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800/70',
  danger:
    'bg-[#fceeee] text-[#974343] border-[#f3d1d1] dark:bg-red-950/70 dark:text-red-300 dark:border-red-800/70',
  neutral:
    'bg-[#edf1f7] text-[#52647f] border-[#dce4ef] dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700',
}

const DOT_CLASSES: Record<StatusTone, string> = {
  success: 'bg-[#2e7d5b] dark:bg-emerald-400',
  info: 'bg-[#1557d6] dark:bg-blue-400',
  warning: 'bg-[#c57d24] dark:bg-amber-400',
  danger: 'bg-[#c44545] dark:bg-red-400',
  neutral: 'bg-[#7487a3] dark:bg-slate-400',
}

export interface StatusMeta {
  label: string
  tone: StatusTone
}

export const TENANT_STATUS_META: Record<string, StatusMeta> = {
  active: { label: 'Aktif', tone: 'success' },
  trial: { label: 'Trial', tone: 'info' },
  past_due: { label: 'Menunggak', tone: 'danger' },
  suspended: { label: 'Ditangguhkan', tone: 'warning' },
  cancelled: { label: 'Dibatalkan', tone: 'neutral' },
  expired: { label: 'Kedaluwarsa', tone: 'neutral' },
}

export const LEAD_STATUS_META: Record<string, StatusMeta> = {
  new: { label: 'Baru', tone: 'info' },
  contacted: { label: 'Dihubungi', tone: 'warning' },
  converted: { label: 'Converted', tone: 'success' },
  rejected: { label: 'Ditolak', tone: 'neutral' },
}

export const ORDER_STATUS_META: Record<string, StatusMeta> = {
  pending: { label: 'Baru / Antre', tone: 'info' },
  active: { label: 'Pengerjaan', tone: 'success' },
  completed: { label: 'Selesai', tone: 'neutral' },
  cancelled: { label: 'Dibatalkan', tone: 'danger' },
}

export const INVOICE_STATUS_META: Record<string, StatusMeta> = {
  unpaid: { label: 'Belum Bayar', tone: 'warning' },
  awaiting_payment: { label: 'Menunggu Bayar', tone: 'info' },
  paid: { label: 'Lunas', tone: 'success' },
  failed: { label: 'Gagal', tone: 'danger' },
  expired: { label: 'Kedaluwarsa', tone: 'neutral' },
}

export const ONBOARDING_STATUS_META: Record<string, StatusMeta> = {
  pending_verification: { label: 'Menunggu Verifikasi', tone: 'warning' },
  provisioning: { label: 'Sedang Setup', tone: 'info' },
  portal_failed: { label: 'Setup Gagal', tone: 'danger' },
  needs_attention: { label: 'Perlu Dicek', tone: 'danger' },
  ready: { label: 'Siap', tone: 'success' },
  cancelled: { label: 'Dibatalkan', tone: 'neutral' },
}

export function getStatusMeta(
  map: Record<string, StatusMeta>,
  status: string | null | undefined,
): StatusMeta {
  if (!status) return { label: '-', tone: 'neutral' }
  return map[status] ?? { label: status, tone: 'neutral' }
}

export function StatusPill({
  label,
  tone = 'neutral',
  dot = false,
  className,
}: {
  label: string
  tone?: StatusTone
  dot?: boolean
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-5 whitespace-nowrap',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {dot ? (
        <span
          className={cn('size-1.5 rounded-full shrink-0', DOT_CLASSES[tone])}
          aria-hidden="true"
        />
      ) : null}
      {label}
    </span>
  )
}
