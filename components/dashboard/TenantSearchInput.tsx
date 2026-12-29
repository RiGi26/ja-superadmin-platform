'use client'

import { Search } from 'lucide-react'

export function TenantSearchInput({
  defaultValue,
  platform,
  status,
}: {
  defaultValue: string
  platform: string
  status: string
}) {
  function buildUrl(q: string) {
    const params = { platform, status, q, page: '1' }
    const qs = Object.entries(params)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
    return `/dashboard/tenants${qs ? `?${qs}` : ''}`
  }

  return (
    <div className="relative w-full sm:w-64">
      <Search
        size={15}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="text"
        defaultValue={defaultValue}
        placeholder="Cari nama atau slug…"
        className="w-full bg-card border border-input text-foreground text-sm rounded-lg pl-9 pr-3 py-2 focus:outline-none focus:border-primary focus:ring-3 focus:ring-ring/20 placeholder:text-muted-foreground transition-colors"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            window.location.href = buildUrl((e.target as HTMLInputElement).value)
          }
        }}
      />
    </div>
  )
}
