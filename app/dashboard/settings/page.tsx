import Link from 'next/link'
import {
  isMfaEnforced,
  isOperatorTableEnforced,
  requireSuperadminPage,
} from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  CORE_E1_HOST,
  extractSupabaseHost,
  isCoreE1Mode,
  readCoreE1OperatorsV2,
  readCoreE1SystemPosture,
} from '@/lib/superadmin-e1-read'
import type { CoreE1OperatorV2 } from '@/lib/superadmin-e1-schemas'
import { isHubOpsBridgeConfigured } from '@/lib/superadmin-hub-bridge'
import { CoreE1ErrorBanner } from '@/components/dashboard/CoreE1ErrorBanner'
import { OperatorManager } from '@/components/dashboard/OperatorManager'
import { parseSuperadminEmails } from '@/lib/superadmin'
import { ACTIVE_PLATFORM_KEYS, getPlatformLabel } from '@/lib/dashboard-platforms'
import { formatRupiah } from '@/lib/dashboard-billing'
import { StatusPill } from '@/components/dashboard/StatusPill'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Database, KeyRound, Lock, ShieldCheck, Users } from 'lucide-react'

export const dynamic = 'force-dynamic'

type PlanRow = {
  id: string
  platform: string
  tier: string
  tier_display_name: string
  price_monthly: number
  is_active: boolean
}

export default async function SettingsPage() {
  const session = await requireSuperadminPage()
  const dbHost = extractSupabaseHost() ?? 'belum diset'
  const coreE1 = isCoreE1Mode()
  const isCoreE1Host = dbHost === CORE_E1_HOST
  const allowlistCount = parseSuperadminEmails().length
  const mfaEnforced = isMfaEnforced()
  const operatorTableEnforced = isOperatorTableEnforced()
  const syncSecretConfigured = Boolean(process.env.BILLING_SYNC_SECRET?.trim())
  const hubBridgeConfigured = isHubOpsBridgeConfigured()

  let plans: PlanRow[] = []
  let operatorsV2: CoreE1OperatorV2[] = []
  let operatorsMissingRpc = false
  let billingMode: string | null = null
  let e1Error: { error: string; missingRpc: boolean } | null = null

  if (coreE1) {
    const [postureRes, opsV2Res] = await Promise.all([
      readCoreE1SystemPosture(session.userId),
      readCoreE1OperatorsV2(session.userId),
    ])
    if (!postureRes.ok) {
      e1Error = { error: postureRes.error, missingRpc: postureRes.missingRpc }
    } else {
      plans = postureRes.data.plans
      billingMode = postureRes.data.billing_settings.payment_mode ?? null
    }
    if (opsV2Res.ok) {
      operatorsV2 = opsV2Res.data
    } else {
      operatorsMissingRpc = opsV2Res.missingRpc
      if (postureRes.ok) {
        operatorsV2 = postureRes.data.operators.map((op) => ({
          core_subject: op.core_subject,
          email: null,
          role: op.role,
          label: op.label,
          is_active: op.is_active,
          email_confirmed: true,
          is_banned: false,
          is_deleted: false,
          last_sign_in_at: null,
          created_at: op.created_at,
          revoked_at: null,
        }))
      }
    }
  } else {
    const db = createAdminClient()
    const { data: plansData } = await db
      .from('subscription_plans')
      .select('id, platform, tier, tier_display_name, price_monthly, is_active')
      .in('platform', [...ACTIVE_PLATFORM_KEYS])
      .order('platform', { ascending: false })
      .order('price_monthly', { ascending: true })
    plans = (plansData ?? []) as PlanRow[]
  }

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

      {e1Error ? <CoreE1ErrorBanner error={e1Error.error} missingRpc={e1Error.missingRpc} /> : null}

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
              <span className="text-muted-foreground">Mode Sumber Data</span>
              <StatusPill
                label={coreE1 || isCoreE1Host ? 'Core E1 RPC' : 'DB Legacy (Pra-Switch)'}
                tone={coreE1 || isCoreE1Host ? 'success' : 'warning'}
                dot
              />
            </div>
            {billingMode ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Billing Core E1</span>
                <span className="font-mono text-xs text-foreground">{billingMode}</span>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">HMAC Portal Sync</span>
              <StatusPill
                label={syncSecretConfigured ? 'Terkonfigurasi' : 'Belum diset'}
                tone={syncSecretConfigured ? 'success' : 'neutral'}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Hub Ops Bridge</span>
              <StatusPill
                label={hubBridgeConfigured ? 'Siap' : 'Belum diset'}
                tone={hubBridgeConfigured ? 'success' : 'warning'}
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
                label={operatorTableEnforced ? 'Wajib (Core E1)' : 'Opsional (Siap Aktif)'}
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
            <Link
              href="/mfa?next=/dashboard/settings"
              className="inline-flex items-center justify-center gap-1.5 w-full min-h-11 sm:min-h-9 rounded-lg border border-border bg-muted/40 px-3 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
            >
              <KeyRound size={13} /> Kelola MFA TOTP Sesi Ini
            </Link>
          </CardContent>
        </Card>
      </div>

      {coreE1 ? (
        <Card className="bg-card border-border shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Users size={14} /> Manajemen Operator Core E1 ({operatorsV2.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Selaraskan juga daftar email operator pada env <span className="font-mono">SUPERADMIN_EMAILS</span> di Customer Hub agar akun operator ditolak sebagai customer billing.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <OperatorManager
              operators={operatorsV2}
              currentUserId={session.userId}
              canWrite={session.role === 'superadmin'}
              mfaVerified={session.mfaVerified}
              missingRpc={operatorsMissingRpc}
            />
          </CardContent>
        </Card>
      ) : null}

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
