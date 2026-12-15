import 'server-only'

export function managedSandboxEnabled() {
  const env = process.env
  const signing = env.MIDTRANS_SIGNATURE_SECRET_SANDBOX?.trim()
  const server = env.MIDTRANS_SERVER_KEY_SANDBOX?.trim()
  const providerReady = env.STOCK_DUITKU_SANDBOX === 'true'
    ? !!env.DUITKU_SANDBOX_MERCHANT_CODE?.trim() && !!env.DUITKU_SANDBOX_API_KEY?.trim() &&
      !env.DUITKU_PRODUCTION_API_KEY && !env.DUITKU_API_KEY
    : !!signing && !!server && signing !== server
  return env.STOCK_MANAGED_SANDBOX_ENABLED === 'true' && env.BILLING_SANDBOX_UAT_ENABLED === 'true' &&
    env.NEXT_PUBLIC_SUPABASE_URL === 'https://mcvekinhgcqygfddyifs.supabase.co' &&
    env.WEBZOKA_HUB_APP_URL === 'https://hub.webzoka.com' && env.HUB_GOOGLE_PUBLIC_ENABLED === 'true' &&
    !env.CODESPACE_NAME && env.WZ05_HOSTED_BASIC_ENABLED !== 'true' &&
    !env.MIDTRANS_SERVER_KEY && !env.MIDTRANS_SERVER_KEY_PRODUCTION &&
    providerReady && (env.BILLING_SYNC_SECRET?.trim().length ?? 0) >= 32
}
