'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { formatRupiah } from '@/lib/dashboard-billing'
import { Building2, Loader2, ReceiptText, Search, Truck } from 'lucide-react'

type LookupResponse = {
  ok?: boolean
  companies?: Array<{
    company_id: string
    display_name: string
    company_status: string
    owner_email: string | null
  }>
  invoices?: Array<{
    id: string
    company_id: string | null
    company_name: string | null
    product: string
    order_ref: string | null
    status: string
    amount: number
  }>
  deliveries?: Array<{
    delivery_id: string
    invoice_id: string
    company_id: string
    company_name: string | null
    state: string
  }>
}

export function GlobalLookup() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<LookupResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) return

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/admin/lookup?q=${encodeURIComponent(q)}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const json = (await res.json().catch(() => null)) as LookupResponse & { error?: string } | null
        if (!res.ok || !json?.ok) {
          setError(json?.error ?? 'Pencarian gagal.')
          setData(null)
          return
        }
        setData(json)
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError('Koneksi gagal saat mencari.')
        }
      } finally {
        setLoading(false)
      }
    }, 220)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, query])

  function navigateTo(href: string) {
    setOpen(false)
    setQuery('')
    router.push(href)
  }

  const companies = data?.companies ?? []
  const invoices = data?.invoices ?? []
  const deliveries = data?.deliveries ?? []
  const totalResults = companies.length + invoices.length + deliveries.length

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label="Cari cepat company, email, invoice, atau delivery"
        className="min-h-10 sm:min-h-9 gap-2 text-muted-foreground hover:text-foreground px-2.5 sm:px-3"
      >
        <Search size={15} />
        <span className="hidden md:inline text-xs font-normal">Cari cepat…</span>
        <kbd className="hidden lg:inline-flex items-center rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
          Ctrl K
        </kbd>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-hidden flex flex-col sm:max-w-lg p-0 gap-0">
          <DialogHeader className="px-4 pt-4 pb-3 border-b border-border pr-12">
            <DialogTitle className="text-sm font-semibold">
              Pencarian Cepat Support
            </DialogTitle>
            <div className="relative mt-2">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => {
                  const next = e.target.value
                  setQuery(next)
                  if (next.trim().length < 2) {
                    setData(null)
                    setError(null)
                    setLoading(false)
                  }
                }}
                placeholder="Nama company, email owner, order ref, UUID…"
                className="w-full min-h-11 rounded-lg border border-input bg-background pl-9 pr-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-2 focus:ring-ring/20"
              />
            </div>
          </DialogHeader>

          <div className="overflow-y-auto p-3 space-y-4 flex-1 min-h-40 max-h-[60dvh]">
            {query.trim().length < 2 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                Ketik minimal 2 karakter untuk mencari Company, Email Owner, Invoice, atau Delivery ID.
              </p>
            ) : loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 size={14} className="animate-spin" /> Mencari di Core E1…
              </div>
            ) : error ? (
              <p className="text-xs text-destructive text-center py-8">{error}</p>
            ) : totalResults === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                Tidak ada hasil untuk &ldquo;{query.trim()}&rdquo;.
              </p>
            ) : (
              <>
                {companies.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Building2 size={11} /> Companies ({companies.length})
                    </p>
                    {companies.map((c) => (
                      <button
                        key={c.company_id}
                        type="button"
                        onClick={() => navigateTo(`/dashboard/tenants/${c.company_id}`)}
                        className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left hover:bg-muted transition-colors min-h-11"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">{c.display_name}</p>
                          <p className="text-xs font-mono text-muted-foreground truncate">
                            {c.owner_email ?? c.company_id}
                          </p>
                        </div>
                        <StatusPill label={c.company_status} tone={c.company_status === 'active' ? 'success' : 'neutral'} className="text-[10px]" />
                      </button>
                    ))}
                  </div>
                ) : null}

                {invoices.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <ReceiptText size={11} /> Invoices ({invoices.length})
                    </p>
                    {invoices.map((inv) => (
                      <button
                        key={`${inv.product}-${inv.id}`}
                        type="button"
                        onClick={() =>
                          navigateTo(
                            inv.company_id
                              ? `/dashboard/tenants/${inv.company_id}`
                              : `/dashboard/subscriptions?tab=invoices&q=${encodeURIComponent(inv.order_ref ?? inv.id)}`,
                          )
                        }
                        className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left hover:bg-muted transition-colors min-h-11"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-mono font-medium text-foreground truncate">
                            {inv.order_ref ?? inv.id.slice(0, 12)}
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {inv.company_name ?? '-'} · {formatRupiah(inv.amount)}
                          </p>
                        </div>
                        <StatusPill
                          label={inv.status}
                          tone={inv.status === 'paid' ? 'success' : inv.status === 'failed' ? 'danger' : 'warning'}
                          className="text-[10px]"
                        />
                      </button>
                    ))}
                  </div>
                ) : null}

                {deliveries.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Truck size={11} /> Deliveries ({deliveries.length})
                    </p>
                    {deliveries.map((d) => (
                      <button
                        key={d.delivery_id}
                        type="button"
                        onClick={() => navigateTo(`/dashboard/tenants/${d.company_id}`)}
                        className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left hover:bg-muted transition-colors min-h-11"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-mono font-medium text-foreground truncate">
                            {d.delivery_id}
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {d.company_name ?? d.company_id}
                          </p>
                        </div>
                        <StatusPill
                          label={d.state}
                          tone={d.state === 'active' ? 'success' : d.state === 'pending' ? 'danger' : 'neutral'}
                          className="text-[10px]"
                        />
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
