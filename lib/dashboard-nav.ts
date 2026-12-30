import {
  Activity,
  Building2,
  CreditCard,
  LayoutDashboard,
  ScrollText,
  Settings,
  type LucideIcon,
} from 'lucide-react'

export interface DashboardNavItem {
  label: string
  href: string
  icon: LucideIcon
}

export interface DashboardNavGroup {
  title: string
  items: DashboardNavItem[]
}

export const DASHBOARD_NAV_GROUPS: DashboardNavGroup[] = [
  {
    title: 'Utama',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    ],
  },
  {
    title: 'Pelanggan & Produk',
    items: [
      { label: 'Tenants', href: '/dashboard/tenants', icon: Building2 },
    ],
  },
  {
    title: 'Keuangan',
    items: [
      { label: 'Subscriptions', href: '/dashboard/subscriptions', icon: CreditCard },
    ],
  },
  {
    title: 'Sistem',
    items: [
      { label: 'Ops Monitor', href: '/dashboard/ops', icon: Activity },
      { label: 'Audit Log', href: '/dashboard/audit', icon: ScrollText },
      { label: 'Settings', href: '/dashboard/settings', icon: Settings },
    ],
  },
]

export function isNavItemActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard'
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function getDashboardPageTitle(pathname: string): { title: string; section: string } {
  if (pathname === '/dashboard') {
    return { title: 'Dashboard', section: 'Utama' }
  }
  if (pathname.startsWith('/dashboard/tenants/')) {
    return { title: 'Detail Tenant', section: 'Pelanggan & Produk' }
  }
  if (pathname === '/mfa' || pathname.startsWith('/mfa/')) {
    return { title: 'Keamanan & MFA', section: 'Akun Operator' }
  }

  for (const group of DASHBOARD_NAV_GROUPS) {
    for (const item of group.items) {
      if (isNavItemActive(pathname, item.href)) {
        return { title: item.label, section: group.title }
      }
    }
  }

  return { title: 'Dashboard', section: 'Superadmin' }
}
