'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AlertCircle, CheckCircle2, Loader2, Copy } from 'lucide-react'
import type { SubscriptionPlan } from '@/types/tenant'

interface Props {
  plans: Pick<SubscriptionPlan, 'id' | 'platform' | 'tier' | 'tier_display_name' | 'price_monthly'>[]
  defaultName?: string
  defaultEmail?: string
}

function slugify(str: string) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function formatPhone(raw: string) {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('08')) return '628' + digits.slice(1)
  if (digits.startsWith('8')) return '628' + digits
  return digits
}

export function CreateTenantForm({ plans, defaultName = '', defaultEmail = '' }: Props) {
  const platform = 'lms'
  const [name, setName] = useState(defaultName)
  const [slug, setSlug] = useState(defaultName ? slugify(defaultName) : '')
  const [planId, setPlanId] = useState(plans[0]?.id ?? '')
  const [ownerName, setOwnerName] = useState('')
  const [ownerEmail, setOwnerEmail] = useState(defaultEmail)
  const [ownerPhone, setOwnerPhone] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ tenantName: string; email: string; password: string } | null>(
    null,
  )
  const [copied, setCopied] = useState(false)

  const filteredPlans = plans.filter((p) => p.platform === platform)

  const handleNameChange = (val: string) => {
    setName(val)
    setSlug(slugify(val))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    const res = await fetch('/api/admin/tenants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        slug,
        platform,
        plan_id: planId,
        owner_name: ownerName,
        owner_email: ownerEmail,
        owner_phone: ownerPhone ? formatPhone(ownerPhone) : undefined,
      }),
    })

    const data = await res.json()
    setLoading(false)

    if (!res.ok) {
      setError(data.error ?? 'Terjadi kesalahan. Coba lagi.')
      return
    }

    setResult({
      tenantName: data.tenant.name,
      email: data.owner.email,
      password: data.owner.temporaryPassword,
    })
  }

  const copyPassword = async () => {
    if (!result) return
    await navigator.clipboard.writeText(result.password)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  if (result) {
    return (
      <Card className="bg-card border-border shadow-xs">
        <CardContent className="pt-6">
          <div className="flex items-center gap-3 mb-5">
            <CheckCircle2 size={20} className="text-[#275b45] dark:text-emerald-400" />
            <p className="font-semibold text-foreground">
              Tenant &ldquo;{result.tenantName}&rdquo; berhasil dibuat!
            </p>
          </div>
          <div className="bg-muted/60 border border-border rounded-xl p-4 space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Email</span>
              <span className="text-foreground font-mono">{result.email}</span>
            </div>
            <div className="flex justify-between items-center gap-4">
              <span className="text-muted-foreground">Password Sementara</span>
              <div className="flex items-center gap-2">
                <span className="text-foreground font-mono bg-background border border-border px-2 py-0.5 rounded">
                  {result.password}
                </span>
                <button
                  type="button"
                  onClick={copyPassword}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  aria-label="Salin password sementara"
                >
                  {copied ? (
                    <CheckCircle2 size={14} className="text-[#275b45] dark:text-emerald-400" />
                  ) : (
                    <Copy size={14} />
                  )}
                </button>
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            Simpan password ini — tidak akan ditampilkan lagi. Welcome email sudah terkirim ke owner.
          </p>
          <Button
            onClick={() => {
              setResult(null)
              setName('')
              setSlug('')
              setOwnerName('')
              setOwnerEmail('')
              setOwnerPhone('')
            }}
            variant="outline"
            className="mt-4"
          >
            Buat Tenant Lain
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <div className="flex items-start gap-2 bg-destructive/10 border border-destructive/30 rounded-xl p-3">
          <AlertCircle size={15} className="text-destructive flex-shrink-0 mt-0.5" />
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Informasi Tenant */}
      <Card className="bg-card border-border shadow-xs">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-card-foreground">
            Informasi Tenant
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">Portal</Label>
            <div className="flex h-9 items-center rounded-lg border border-border bg-muted/50 px-3 text-sm font-medium text-foreground">
              Portal Learn (LMS)
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">
              Nama Bisnis / Institusi *
            </Label>
            <Input
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              required
              placeholder="Contoh: Akademi Cepat Indonesia"
              className="bg-background border-input text-foreground"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">Slug *</Label>
            <Input
              value={slug}
              onChange={(e) => setSlug(slugify(e.target.value))}
              required
              placeholder="akademi-cepat-indonesia"
              className="bg-background border-input text-foreground font-mono"
            />
            {slug && (
              <p className="text-xs text-muted-foreground">Preview: {slug}.webzoka.com</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Informasi Owner */}
      <Card className="bg-card border-border shadow-xs">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-card-foreground">
            Informasi Owner
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">
              Nama Lengkap *
            </Label>
            <Input
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              required
              placeholder="Nama owner"
              className="bg-background border-input text-foreground"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">
              Email Owner *
            </Label>
            <Input
              type="email"
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              required
              placeholder="owner@bisnis.com"
              className="bg-background border-input text-foreground"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">
              WhatsApp
            </Label>
            <Input
              value={ownerPhone}
              onChange={(e) => setOwnerPhone(e.target.value)}
              placeholder="08xx atau +628xx"
              className="bg-background border-input text-foreground"
            />
          </div>
        </CardContent>
      </Card>

      {/* Subscription */}
      <Card className="bg-card border-border shadow-xs">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-card-foreground">Subscription</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground uppercase tracking-wider">Plan *</Label>
            <Select value={planId} onValueChange={(v) => setPlanId(v ?? '')}>
              <SelectTrigger className="bg-background border-input text-foreground">
                <SelectValue placeholder="Pilih plan LMS..." />
              </SelectTrigger>
              <SelectContent>
                {filteredPlans.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.tier_display_name} — LMS (Rp {p.price_monthly.toLocaleString('id-ID')}/bln)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="text-xs text-muted-foreground bg-muted/60 border border-border rounded-lg px-3 py-2">
            Trial 14 hari gratis. Subscription mulai aktif setelah pembayaran pertama atau aktivasi manual.
          </div>
        </CardContent>
      </Card>

      <Button type="submit" disabled={loading || !planId} className="w-full font-semibold">
        {loading ? (
          <span className="flex items-center gap-2">
            <Loader2 size={15} className="animate-spin" /> Membuat tenant...
          </span>
        ) : (
          'Buat Tenant LMS & Kirim Welcome Email'
        )}
      </Button>
    </form>
  )
}
