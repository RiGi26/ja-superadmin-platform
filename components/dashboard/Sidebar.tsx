'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { DASHBOARD_NAV_GROUPS, isNavItemActive } from '@/lib/dashboard-nav'
import { cn } from '@/lib/utils'

export function DashboardBrand() {
  return (
    <Link
      href="/dashboard"
      className="flex items-center gap-2.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
    >
      <Image
        src="/icons/icon-192.png"
        alt="Webzoka Superadmin"
        width={34}
        height={34}
        className="size-[34px] object-contain shrink-0"
      />
      <div className="min-w-0">
        <p className="text-lg font-extrabold tracking-tight leading-none text-sidebar-foreground">
          web<span className="text-sidebar-primary">zoka</span>
        </p>
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground mt-1">
          Superadmin
        </p>
      </div>
    </Link>
  )
}

export function DashboardNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname()

  return (
    <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Navigasi Superadmin">
      {DASHBOARD_NAV_GROUPS.map((group) => (
        <div key={group.title} className="space-y-1">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground/80">
            {group.title}
          </p>
          <div className="space-y-0.5">
            {group.items.map(({ label, href, icon: Icon }) => {
              const active = isNavItemActive(pathname, href)
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium border transition-colors',
                    active
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground border-sidebar-primary/20 font-semibold'
                      : 'border-transparent text-muted-foreground hover:bg-muted/70 hover:text-sidebar-foreground',
                  )}
                >
                  <Icon
                    size={16}
                    className={cn(
                      'shrink-0',
                      active ? 'text-sidebar-accent-foreground' : 'text-muted-foreground',
                    )}
                  />
                  <span className="truncate">{label}</span>
                </Link>
              )
            })}
          </div>
        </div>
      ))}
    </nav>
  )
}

export function Sidebar() {
  return (
    <aside className="w-64 flex-shrink-0 bg-sidebar border-r border-sidebar-border hidden md:flex flex-col">
      <div className="h-16 px-5 flex items-center border-b border-sidebar-border">
        <DashboardBrand />
      </div>

      <DashboardNavLinks />

      <div className="px-5 py-3.5 border-t border-sidebar-border flex items-center justify-between">
        <p className="text-[10px] text-muted-foreground uppercase tracking-[0.14em] font-semibold">
          Webzoka · Control Plane
        </p>
        <span className="inline-flex items-center rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-accent-foreground">
          Internal
        </span>
      </div>
    </aside>
  )
}
