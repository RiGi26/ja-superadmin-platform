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
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const formData = new FormData(e.currentTarget)
        const val = String(formData.get('q') ?? '')
        window.location.href = buildUrl(val)
      }}
      className="relative w-full sm:w-72"
    >
      <Search
        size={15}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        name="q"
        type="text"
        defaultValue={defaultValue}
        placeholder="Cari nama, email, atau UUID…"
        aria-label="Cari company"
        className="w-full min-h-11 sm:min-h-9 bg-card border border-input text-foreground text-base sm:text-sm rounded-lg pl-9 pr-3 py-2 focus:outline-none focus:border-primary focus:ring-3 focus:ring-ring/20 placeholder:text-muted-foreground transition-colors"
      />
    </form>
  )
}
