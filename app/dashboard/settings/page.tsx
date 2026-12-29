import { createAdminClient } from '@/lib/supabase/admin'
import {
  getDuitkuCallbackUrl,
  getDuitkuExpiryMinutes,
  getDuitkuKeyStatus,
  getDuitkuMode,
} from '@/lib/payments'
import { getPromoCampaign } from '@/lib/platform-settings'
import { ACTIVE_PLATFORM_KEYS } from '@/lib/dashboard-platforms'
import { SettingsClient, type EditablePlan } from './SettingsClient'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const db = createAdminClient()

  const [mode, promo, plansRes] = await Promise.all([
    getDuitkuMode(),
    getPromoCampaign(db),
    db
      .from('subscription_plans')
      .select('id, platform, tier, tier_display_name, price_monthly, price_yearly, is_active')
      .in('platform', [...ACTIVE_PLATFORM_KEYS])
      .order('platform', { ascending: false })
      .order('price_monthly', { ascending: true }),
  ])

  const keyStatus = getDuitkuKeyStatus()
  const callbackUrl = getDuitkuCallbackUrl()
  const expiryMinutes = getDuitkuExpiryMinutes()
  const plans = (plansRes.data ?? []) as EditablePlan[]

  return (
    <SettingsClient
      initialMode={mode}
      keyStatus={keyStatus}
      callbackUrl={callbackUrl}
      expiryMinutes={expiryMinutes}
      initialPlans={plans}
      initialPromo={promo}
    />
  )
}
