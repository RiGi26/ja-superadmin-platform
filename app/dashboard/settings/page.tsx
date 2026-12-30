import {
  isMfaEnforced,
  isOperatorTableEnforced,
  requireSuperadminPage,
} from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseSuperadminEmails } from '@/lib/superadmin'
import { ACTIVE_PLATFORM_KEYS, getPlatformLabel } from '@/lib/dashboard-platforms'
import { formatRupiah } from '@/lib/dashboard-billing'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Database, Lock, ShieldCheck } from 'lucide-react'

export const dynamic = 'force-dynamic'

type PlanRow = {
  id: string
  platform: string
  tier: string
  tier_display_name: string
  price_monthly: number
  price_yearly: number | null
  is_active: boolean
}

function getSupabaseHost(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!raw) return 'belum diset'
  try {
    return new URL(raw).host
  } catch {
    return 'URL tidak valid'
  }
}

export default async function SettingsPage() {
  const session = await requireSuperadminPage()
  const db = createAdminClient()

  const { data: plansData } = await db
    .from('subscription_plans')
    .select('id, platform, tier, tier_display_name, price_monthly, price_yearly, is_active')
    .in('platform', [...ACTIVE_PLATFORM_KEYS])
    .order('platform', { ascending: false })
    .order('price_monthly', { ascending: true })

  const plans = (plansData ?? []) as PlanRow[]
  const dbHost = getSupabaseHost()
  const isCoreE1 = dbHost === 'mcvekinhgcqygfddyifs.supabase.co'
  const allowlistCount = parseSuperadminEmails().length
  const mfaEnforced = isMfaEnforced()
  const operatorTableEnforced = isOperatorTableEnforced()
  const syncSecretConfigured = Boolean(process.env.BILLING_SYNC_SECRET?.trim())

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          System Posture &amp; Settings
        </h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Tampilan read-only konfigurasi Superadmin Control Plane. Katalog harga dan gateway Duitku dikelola terpusat melalui Core E1 &amp; Customer Hub.
        </p>
      </div>

      {/* Security & DB Posture */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="bg-card border-border shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Database size={15} /> Koneksi Core Database
            </CardTitle>
            <CardDescription className="text-xs">
              Target Supabase aktif untuk deployment Superadmin ini
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Host</span>
              <span className="font-mono text-xs text-foreground break-all">{dbHost}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Status Target</span>
              <StatusPill
                label={isCoreE1 ? 'Core E1 Production' : 'DB Legacy (Pra-Fase 2)'}
                tone={isCoreE1 ? 'success' : 'warning'}
                dot
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">HMAC Portal Sync</span>
              <StatusPill
                label={syncSecretConfigured ? 'Terkonfigurasi' : 'Belum diset'}
                tone={syncSecretConfigured ? 'success' : 'neutral'}
              />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card border-border shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <ShieldCheck size={15} /> Keamanan &amp; Otorisasi Operator
            </CardTitle>
            <CardDescription className="text-xs">
              Defense-in-depth untuk isolasi operator vs customer Hub
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Allowlist Env</span>
              <span className="font-mono text-xs text-foreground">{allowlistCount} email</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Dual-Key Operator DB</span>
              <StatusPill
                label={operatorTableEnforced ? 'Wajib (Core E1)' : 'Siap Fase 2'}
                tone={operatorTableEnforced ? 'success' : 'info'}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">MFA TOTP (AAL2)</span>
              <StatusPill
                label={mfaEnforced ? 'Wajib' : session.mfaVerified ? 'Sesi AAL2' : 'Opsional (AAL1)'}
                tone={mfaEnforced || session.mfaVerified ? 'success' : 'warning'}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Read-only Plan Snapshot */}
      <Card className="bg-card border-border shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Lock size={14} /> Katalog Paket Aktif (Read-Only)
          </CardTitle>
          <CardDescription className="text-xs">
            Kontrak harga berversi di Core bersifat immutable; perubahan paket baru dilakukan lewat migrasi terkontrol.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {plans.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada data paket terbaca.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[520px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="py-2.5 text-left font-medium">Portal</th>
                    <th className="py-2.5 text-left font-medium">Paket</th>
                    <th className="py-2.5 text-right font-medium">Bulanan</th>
                    <th className="py-2.5 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {plans.map((plan) => (
                    <tr
                      key={plan.id}
                      className="border-b border-border/60 last:border-0"
                    >
                      <td className="py-3 text-foreground font-medium">
                        {getPlatformLabel(plan.platform)}
                      </td>
                      <td className="py-3 text-foreground">
                        {plan.tier_display_name}{' '}
                        <span className="text-xs text-muted-foreground font-mono">({plan.tier})</span>
                      </td>
                      <td className="py-3 text-right font-medium text-foreground tabular-nums">
                        {formatRupiah(plan.price_monthly)}
                      </td>
                      <td className="py-3 text-right">
                        <StatusPill
                          label={plan.is_active ? 'Aktif' : 'Nonaktif'}
                          tone={plan.is_active ? 'success' : 'neutral'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
