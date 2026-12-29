import type { StatusTone } from '@/components/dashboard/StatusPill'

export const ACTIVE_PLATFORM_KEYS = ['stock', 'lms'] as const
export type ActivePlatformKey = (typeof ACTIVE_PLATFORM_KEYS)[number]

export interface DashboardPlatformMeta {
  key: ActivePlatformKey
  label: string
  shortLabel: string
  portalLabel: string
  description: string
  tone: StatusTone
}

export const DASHBOARD_PLATFORMS: DashboardPlatformMeta[] = [
  {
    key: 'stock',
    label: 'Portal Business (Stock)',
    shortLabel: 'Stock',
    portalLabel: 'Portal Business',
    description: 'Operasional inventaris & bisnis Webzoka',
    tone: 'info',
  },
  {
    key: 'lms',
    label: 'Portal Learn (LMS)',
    shortLabel: 'LMS',
    portalLabel: 'Portal Learn',
    description: 'Platform pembelajaran & kelas Webzoka',
    tone: 'success',
  },
]

const PLATFORM_MAP: Record<string, DashboardPlatformMeta> = Object.fromEntries(
  DASHBOARD_PLATFORMS.map((p) => [p.key, p]),
)

export function isActivePlatform(platform: string | null | undefined): platform is ActivePlatformKey {
  return platform === 'stock' || platform === 'lms'
}

export function getPlatformMeta(platform: string | null | undefined): DashboardPlatformMeta | null {
  if (!platform) return null
  return PLATFORM_MAP[platform] ?? null
}

export function getPlatformLabel(platform: string | null | undefined): string {
  if (!platform) return '-'
  return PLATFORM_MAP[platform]?.label ?? platform
}

export function getPlatformShortLabel(platform: string | null | undefined): string {
  if (!platform) return '-'
  return PLATFORM_MAP[platform]?.shortLabel ?? platform
}
