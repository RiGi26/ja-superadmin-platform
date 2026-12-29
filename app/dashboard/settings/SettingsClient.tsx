'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Check,
  Copy,
  CreditCard,
  Loader2,
  Package,
  RefreshCw,
  Tag,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { getPlatformLabel } from '@/lib/dashboard-platforms'
import type { GatewayMode } from '@/types/billing'
import type { PromoCampaign } from '@/lib/platform-settings'

export interface EditablePlan {
  id: string
  platform: string
  tier: string
  tier_display_name: string
  price_monthly: number
  price_yearly: number
  is_active: boolean
}

type SettingsTab = 'gateway' | 'plans' | 'promo'

export function SettingsClient({
  initialMode,
  keyStatus,
  callbackUrl,
  expiryMinutes,
  initialPlans,
  initialPromo,
}: {
  initialMode: GatewayMode
  keyStatus: Record<GatewayMode, boolean>
  callbackUrl: string
  expiryMinutes: number
  initialPlans: EditablePlan[]
  initialPromo: PromoCampaign
}) {
  const router = useRouter()
  const [tab, setTab] = useState<SettingsTab>('gateway')

  // Duitku state
  const [mode, setMode] = useState<GatewayMode>(initialMode)
  const [savingMode, setSavingMode] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)

  // Plans state
  const [plans, setPlans] = useState<EditablePlan[]>(initialPlans)
  const [savingPlanId, setSavingPlanId] = useState<string | null>(null)

  // Promo state
  const [promo, setPromo] = useState<PromoCampaign>(initialPromo)
  const [savingPromo, setSavingPromo] = useState(false)

  async function handleCopyCallback() {
    try {
      await navigator.clipboard.writeText(callbackUrl)
      setCopiedUrl(true)
      toast.success('Callback URL disalin.')
      setTimeout(() => setCopiedUrl(false), 2000)
    } catch {
      toast.error('Gagal menyalin URL.')
    }
  }

  async function handleSwitchMode(nextMode: GatewayMode) {
    if (nextMode === mode) return
    setSavingMode(true)
    try {
      const res = await fetch('/api/admin/settings/duitku', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Gagal mengubah mode Duitku.')
        return
      }
      setMode(nextMode)
      toast.success(`Mode Duitku diubah ke ${nextMode.toUpperCase()}.`)
      router.refresh()
    } catch {
      toast.error('Koneksi gagal.')
    } finally {
      setSavingMode(false)
    }
  }

  function updatePlanDraft(id: string, patch: Partial<EditablePlan>) {
    setPlans((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }

  async function handleSavePlan(plan: EditablePlan) {
    setSavingPlanId(plan.id)
    try {
      const res = await fetch('/api/admin/settings/plans', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: plan.id,
          tier_display_name: plan.tier_display_name,
          price_monthly: Math.round(Number(plan.price_monthly)),
          price_yearly: Math.round(Number(plan.price_yearly)),
          is_active: plan.is_active,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Gagal menyimpan paket.')
        return
      }
      toast.success(`Paket "${plan.tier_display_name}" disimpan.`)
      router.refresh()
    } catch {
      toast.error('Koneksi gagal.')
    } finally {
      setSavingPlanId(null)
    }
  }

  async function handleSavePromo(e: React.FormEvent) {
    e.preventDefault()
    setSavingPromo(true)
    try {
      const res = await fetch('/api/admin/settings/promo', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          active: promo.active,
          discountPct: Math.round(Number(promo.discountPct)),
          tier: promo.tier,
          months: Math.round(Number(promo.months)),
          startDate: promo.startDate || null,
          endDate: promo.endDate || null,
          code: promo.code,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Gagal menyimpan kampanye promo.')
        return
      }
      toast.success('Kampanye promo disimpan.')
      router.refresh()
    } catch {
      toast.error('Koneksi gagal.')
    } finally {
      setSavingPromo(false)
    }
  }

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Settings</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Konfigurasi Payment Gateway Duitku, harga paket Stock/LMS, dan kampanye promo
        </p>
      </div>

      {/* Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-border bg-muted/40 p-1 gap-1">
        {[
          { id: 'gateway' as const, label: 'Payment Gateway (Duitku)', icon: CreditCard },
          { id: 'plans' as const, label: 'Paket & Harga', icon: Package },
          { id: 'promo' as const, label: 'Kampanye Promo', icon: Tag },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              tab === id
                ? 'bg-card text-foreground shadow-xs border border-border'
                : 'text-muted-foreground hover:text-foreground border border-transparent'
            }`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      {tab === 'gateway' ? (
        <div className="space-y-4">
          <Card className="bg-card border-border shadow-xs">
            <CardHeader>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <CardTitle className="text-base">Environment Duitku POP</CardTitle>
                  <CardDescription className="mt-1">
                    Mode ini menentukan environment untuk invoice baru. Callback &amp; inquiry selalu
                    memverifikasi menggunakan mode yang tersimpan di masing-masing invoice.
                  </CardDescription>
                </div>
                <StatusPill
                  label={mode === 'production' ? 'PRODUCTION' : 'SANDBOX'}
                  tone={mode === 'production' ? 'success' : 'warning'}
                  dot
                  className="font-mono text-[11px]"
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(['sandbox', 'production'] as GatewayMode[]).map((candidate) => {
                  const active = mode === candidate
                  const ready = keyStatus[candidate]
                  return (
                    <button
                      key={candidate}
                      type="button"
                      disabled={savingMode || (!ready && !active)}
                      onClick={() => handleSwitchMode(candidate)}
                      className={`text-left rounded-xl border p-4 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                        active
                          ? 'border-primary bg-secondary/70'
                          : 'border-border bg-background hover:border-foreground/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground uppercase">
                          {candidate}
                        </span>
                        <StatusPill
                          label={ready ? 'Key Siap' : 'Key Belum Diset'}
                          tone={ready ? 'success' : 'danger'}
                          className="text-[10px] px-1.5 py-0"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground mt-1.5">
                        {candidate === 'sandbox'
                          ? 'Gunakan untuk pengujian transaksi & simulasi pembayaran Duitku.'
                          : 'Mode live untuk menerima pembayaran asli dari pelanggan Webzoka.'}
                      </p>
                      {active ? (
                        <p className="text-[11px] font-semibold text-primary mt-2 flex items-center gap-1">
                          <Check size={12} /> Sedang aktif
                        </p>
                      ) : savingMode ? (
                        <p className="text-[11px] text-muted-foreground mt-2 flex items-center gap-1">
                          <Loader2 size={12} className="animate-spin" /> Memperbarui…
                        </p>
                      ) : null}
                    </button>
                  )
                })}
              </div>

              <div className="space-y-2 border-t border-border pt-4">
                <Label className="text-xs uppercase tracking-wider text-muted-foreground">
                  Callback URL Duitku
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={callbackUrl}
                    className="font-mono text-xs bg-muted/40"
                  />
                  <Button type="button" variant="outline" size="sm" onClick={handleCopyCallback}>
                    {copiedUrl ? (
                      <Check size={14} className="text-[#275b45] dark:text-emerald-400" />
                    ) : (
                      <Copy size={14} />
                    )}
                    Salin
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Tempel URL ini pada <strong>Proyek Saya → Edit Proyek → URL Callback</strong> di
                  Merchant Portal Duitku. Masa berlaku invoice default:{' '}
                  <span className="font-medium text-foreground">{expiryMinutes} menit</span>.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === 'plans' ? (
        <div className="space-y-4">
          {plans.length === 0 ? (
            <Card className="bg-card border-border">
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                Belum ada paket Stock atau LMS di tabel <code className="font-mono">subscription_plans</code>.
              </CardContent>
            </Card>
          ) : (
            plans.map((plan) => (
              <Card key={plan.id} className="bg-card border-border shadow-xs">
                <CardContent className="pt-5 space-y-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm font-semibold text-foreground">
                        {getPlatformLabel(plan.platform)}
                      </span>
                      <StatusPill
                        label={plan.tier}
                        tone={plan.platform === 'stock' ? 'info' : 'success'}
                        className="text-[10px] font-mono uppercase px-1.5 py-0"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={plan.is_active}
                        onChange={(e) => updatePlanDraft(plan.id, { is_active: e.target.checked })}
                        className="rounded border-input"
                      />
                      Aktif di publik &amp; checkout
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Nama Tampilan</Label>
                      <Input
                        value={plan.tier_display_name}
                        onChange={(e) =>
                          updatePlanDraft(plan.id, { tier_display_name: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Harga Bulanan (Rp)</Label>
                      <Input
                        type="number"
                        min={0}
                        className="tabular-nums"
                        value={plan.price_monthly}
                        onChange={(e) =>
                          updatePlanDraft(plan.id, { price_monthly: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Harga Tahunan (Rp)</Label>
                      <Input
                        type="number"
                        min={0}
                        className="tabular-nums"
                        value={plan.price_yearly}
                        onChange={(e) =>
                          updatePlanDraft(plan.id, { price_yearly: Number(e.target.value) })
                        }
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      disabled={savingPlanId === plan.id}
                      onClick={() => handleSavePlan(plan)}
                    >
                      {savingPlanId === plan.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      Simpan Paket
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : null}

      {tab === 'promo' ? (
        <Card className="bg-card border-border shadow-xs">
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle className="text-base">Kampanye Promo Langganan</CardTitle>
                <CardDescription className="mt-1">
                  Dihitung otomatis di server saat checkout bulanan pada tier yang dipilih.
                </CardDescription>
              </div>
              <StatusPill
                label={promo.active ? 'Aktif' : 'Nonaktif'}
                tone={promo.active ? 'success' : 'neutral'}
                dot
              />
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSavePromo} className="space-y-4">
              <label className="inline-flex items-center gap-2.5 text-sm font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={promo.active}
                  onChange={(e) => setPromo({ ...promo, active: e.target.checked })}
                  className="rounded border-input"
                />
                Aktifkan kampanye promo
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Kode Kampanye</Label>
                  <Input
                    required
                    value={promo.code}
                    onChange={(e) => setPromo({ ...promo, code: e.target.value })}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Tier Target</Label>
                  <select
                    value={promo.tier}
                    onChange={(e) => setPromo({ ...promo, tier: e.target.value })}
                    className="w-full h-9 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  >
                    <option value="starter">starter</option>
                    <option value="pro">pro</option>
                    <option value="enterprise">enterprise (Pro display)</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Diskon (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={95}
                    value={promo.discountPct}
                    onChange={(e) => setPromo({ ...promo, discountPct: Number(e.target.value) })}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Jumlah Bulan Promo</Label>
                  <Input
                    type="number"
                    min={1}
                    max={24}
                    value={promo.months}
                    onChange={(e) => setPromo({ ...promo, months: Number(e.target.value) })}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Mulai (opsional, ISO/tanggal)</Label>
                  <Input
                    placeholder="2026-12-01"
                    value={promo.startDate ?? ''}
                    onChange={(e) =>
                      setPromo({ ...promo, startDate: e.target.value.trim() || null })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Berakhir (opsional, ISO/tanggal)</Label>
                  <Input
                    placeholder="2027-01-31"
                    value={promo.endDate ?? ''}
                    onChange={(e) =>
                      setPromo({ ...promo, endDate: e.target.value.trim() || null })
                    }
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={savingPromo}>
                  {savingPromo ? <Loader2 size={14} className="animate-spin" /> : null}
                  Simpan Kampanye Promo
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
