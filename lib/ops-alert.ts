import 'server-only'

import { Resend } from 'resend'

type OpsSeverity = 'warning' | 'critical'

type OpsAlertInput = {
  key: string
  subject: string
  severity?: OpsSeverity
  details: Record<string, string | number | boolean | null | undefined>
}

const THROTTLE_MS = 10 * 60_000
const lastSentByKey = new Map<string, number>()

function sanitizeDetails(details: OpsAlertInput['details']): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {}
  for (const [k, v] of Object.entries(details)) {
    if (v === undefined) continue
    if (/secret|token|key|password|authorization|cookie|email/i.test(k)) continue
    out[k] = typeof v === 'string' ? v.slice(0, 200) : v
  }
  return out
}

function shouldSend(key: string, now: number): boolean {
  if (lastSentByKey.size > 200) {
    for (const [k, ts] of lastSentByKey) {
      if (now - ts > THROTTLE_MS) lastSentByKey.delete(k)
    }
  }
  const prev = lastSentByKey.get(key)
  if (prev !== undefined && now - prev < THROTTLE_MS) return false
  lastSentByKey.set(key, now)
  return true
}

function parseSentryDsn(raw: string | undefined) {
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (!url.username || !url.pathname || url.protocol !== 'https:') return null
    const projectId = url.pathname.replace(/^\/+/, '').split('/')[0]
    if (!projectId) return null
    return {
      dsn: raw,
      endpoint: `${url.origin}/api/${projectId}/envelope/`,
      key: url.username,
    }
  } catch {
    return null
  }
}

async function reportToSentry(subject: string, severity: OpsSeverity, safe: Record<string, string | number | boolean | null>) {
  const sentry = parseSentryDsn(process.env.SENTRY_DSN?.trim())
  if (!sentry) return
  try {
    const eventId = crypto.randomUUID().replace(/-/g, '')
    const header = JSON.stringify({ event_id: eventId, dsn: sentry.dsn, sent_at: new Date().toISOString() })
    const itemHeader = JSON.stringify({ type: 'event' })
    const event = JSON.stringify({
      event_id: eventId,
      timestamp: Math.floor(Date.now() / 1000),
      level: severity === 'critical' ? 'error' : 'warning',
      platform: 'node',
      environment: process.env.VERCEL_ENV || 'production',
      logger: 'webzoka-hub',
      message: subject,
      extra: safe,
    })
    await fetch(sentry.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=webzoka-ops/1.0, sentry_key=${sentry.key}`,
      },
      body: `${header}\n${itemHeader}\n${event}\n`,
      signal: AbortSignal.timeout(4000),
      cache: 'no-store',
    })
  } catch {
    // Monitoring must never crash payment/activation handling.
  }
}

/** Sends a throttled, non-PII operational alert via structured log, Resend email, and optional Sentry DSN. */
export async function sendOpsAlert(input: OpsAlertInput): Promise<void> {
  const severity: OpsSeverity = input.severity ?? 'critical'
  const safe = sanitizeDetails(input.details)
  const timestamp = new Date().toISOString()

  console.error(JSON.stringify({
    type: 'ops_alert',
    service: 'webzoka-hub',
    severity,
    key: input.key.slice(0, 120),
    subject: input.subject.slice(0, 160),
    details: safe,
    timestamp,
  }))

  if (!shouldSend(input.key, Date.now())) return

  await Promise.allSettled([
    reportToSentry(input.subject, severity, safe),
    (async () => {
      const apiKey = process.env.RESEND_API_KEY?.trim()
      const from = process.env.RESEND_FROM_EMAIL?.trim()
      const to = process.env.OPS_ALERT_EMAIL?.trim() || 'hello@webzoka.com'
      if (!apiKey || !from) return
      const lines = Object.entries(safe).map(([k, v]) => `- ${k}: ${String(v)}`)
      const text = [
        `[${severity.toUpperCase()}] Webzoka Customer Hub`,
        `Waktu: ${timestamp}`,
        `Ringkasan: ${input.subject}`,
        '',
        'Rincian:',
        ...lines,
        '',
        'Periksa log Vercel & Supabase untuk tindak lanjut.',
      ].join('\n')
      await new Resend(apiKey).emails.send({
        from,
        to,
        subject: `[Webzoka Alert] ${input.subject}`.slice(0, 120),
        text,
      })
    })(),
  ])
}
