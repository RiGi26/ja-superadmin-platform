'use client'

import { useState } from 'react'
import { useTheme } from 'next-themes'
import { createClient } from '@/lib/supabase/client'
import { useRouter, usePathname } from 'next/navigation'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from '@/components/ui/sheet'
import Link from 'next/link'
import { KeyRound, LogOut, Menu, Moon, ShieldAlert, Sun } from 'lucide-react'
import { getDashboardPageTitle } from '@/lib/dashboard-nav'
import { DashboardBrand, DashboardNavLinks } from '@/components/dashboard/Sidebar'
import { GlobalLookup } from '@/components/dashboard/GlobalLookup'

export function Header({
  email,
  mfaVerified = false,
}: {
  email: string
  mfaVerified?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()
  const [mobileOpen, setMobileOpen] = useState(false)
  const initials = email ? email.slice(0, 2).toUpperCase() : 'SA'
  const pageMeta = getDashboardPageTitle(pathname)

  const handleLogout = async () => {
    await fetch('/api/auth/superadmin/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'logout' }),
      keepalive: true,
    }).catch(() => {})
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/login')
  }

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
  }

  return (
    <header className="h-16 flex items-center justify-between gap-3 px-4 md:px-6 border-b border-border bg-card flex-shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden shrink-0"
                aria-label="Buka menu navigasi"
              />
            }
          >
            <Menu size={20} />
          </SheetTrigger>
          <SheetContent
            side="left"
            className="w-68 p-0 bg-sidebar border-r border-sidebar-border flex flex-col"
          >
            <SheetTitle className="sr-only">Menu Navigasi Superadmin</SheetTitle>
            <div className="h-16 px-5 flex items-center border-b border-sidebar-border">
              <DashboardBrand />
            </div>
            <DashboardNavLinks onNavigate={() => setMobileOpen(false)} />
            <div className="px-5 py-3.5 border-t border-sidebar-border">
              <p className="text-[10px] text-muted-foreground uppercase tracking-[0.14em] font-semibold">
                Webzoka · Control Plane
              </p>
            </div>
          </SheetContent>
        </Sheet>

        <div className="min-w-0">
          <p className="text-[11px] font-medium text-muted-foreground leading-none hidden sm:block">
            {pageMeta.section}
          </p>
          <p className="text-sm font-semibold text-foreground truncate sm:mt-1">
            {pageMeta.title}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <GlobalLookup />

        {!mfaVerified ? (
          <Link
            href="/mfa"
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[#f3deb8] bg-[#fff6e9] px-2.5 py-1.5 text-xs font-medium text-[#8a591c] hover:bg-[#ffefd5] dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200 transition-colors"
            title="Aktifkan atau verifikasi MFA TOTP (AAL2)"
          >
            <ShieldAlert size={13} /> AAL1 · Atur MFA
          </Link>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label="Ganti tema tampilan"
          title="Ganti tema Light / Dark"
          className="text-muted-foreground hover:text-foreground min-h-10 min-w-10"
        >
          <Sun size={16} className="hidden dark:block" />
          <Moon size={16} className="block dark:hidden" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-2 rounded-lg px-1.5 sm:px-2 py-1.5 min-h-10 hover:bg-muted transition-colors bg-transparent border border-transparent hover:border-border cursor-pointer">
            <Avatar className="h-7 w-7">
              <AvatarFallback className="bg-secondary text-accent-foreground text-xs font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <span className="text-sm text-foreground/80 max-w-44 truncate hidden lg:inline-block">
              {email}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground min-w-52">
            <div className="px-2.5 py-2">
              <p className="text-xs font-semibold text-foreground truncate">{email}</p>
              <p className="text-[11px] text-muted-foreground">
                Webzoka Superadmin · {mfaVerified ? 'MFA AAL2' : 'AAL1'}
              </p>
            </div>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => router.push('/mfa')}
            >
              <KeyRound size={14} className="mr-2" /> Keamanan &amp; MFA
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              onClick={handleLogout}
              className="text-destructive focus:text-destructive focus:bg-destructive/10 cursor-pointer"
            >
              <LogOut size={14} className="mr-2" /> Logout
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
