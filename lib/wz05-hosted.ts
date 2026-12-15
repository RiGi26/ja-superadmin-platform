import 'server-only'

export const hostedHub = 'https://hub.webzoka.com'

export function hostedBasicEnabled() {
  const env = process.env
  const now = Date.now()
  const end = Date.parse(env.WZ05_SANDBOX_UNTIL ?? '')
  return env.WZ05_HOSTED_BASIC_ENABLED === 'true' && env.BILLING_SANDBOX_UAT_ENABLED === 'true' &&
    env.HUB_GOOGLE_PUBLIC_ENABLED === 'true' && !env.CODESPACE_NAME &&
    env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co' &&
    env.WEBZOKA_HUB_APP_URL === hostedHub && (env.WZ05_SANDBOX_TIER ?? 'basic') === 'basic' &&
    end > now && end <= Math.min(now + 6 * 3600_000, Date.parse('2026-12-25T09:27:00Z')) &&
    !!env.WZ05_HOSTED_DATABASE_URL && !!env.WZ05_HOSTED_CA_BASE64 &&
    !!env.MIDTRANS_SIGNATURE_SECRET_SANDBOX?.trim() &&
    env.MIDTRANS_SIGNATURE_SECRET_SANDBOX.trim() !== env.MIDTRANS_SERVER_KEY_SANDBOX?.trim() &&
    !!env.MIDTRANS_SERVER_KEY_SANDBOX?.trim() && !env.MIDTRANS_SERVER_KEY && !env.MIDTRANS_SERVER_KEY_PRODUCTION &&
    (env.BILLING_SYNC_SECRET?.trim().length ?? 0) >= 32
}
