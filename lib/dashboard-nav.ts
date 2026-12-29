import {
  Activity,
  Building2,
  CreditCard,
  Globe,
  LayoutDashboard,
  ScrollText,
  Settings,
  UserPlus,
  Users,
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
      { label: 'Register Stock', href: '/dashboard/customers/new', icon: UserPlus },
      { label: 'Website Orders', href: '/dashboard/website-orders', icon: Globe },
      { label: 'Leads', href: '/dashboard/leads', icon: Users },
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
      { label: 'Sync & Callback Log', href: '/dashboard/ops', icon: Activity },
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
  if (pathname === '/dashboard/tenants/new') {
    return { title: 'Buat Tenant LMS', section: 'Pelanggan & Produk' }
  }
  if (pathname.startsWith('/dashboard/tenants/')) {
    return { title: 'Detail Tenant', section: 'Pelanggan & Produk' }
  }
  if (pathname.startsWith('/dashboard/customers/onboarding/')) {
    return { title: 'Status Onboarding Stock', section: 'Pelanggan & Produk' }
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
