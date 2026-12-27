import 'server-only'

import { createHash, createHmac } from 'node:crypto'
import { after } from 'next/server'
import { deliverStockOperatorClosure } from '@/lib/stock-member-delivery'
import { z } from 'zod'
import { Resend } from 'resend'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyNativeCoreSession } from '@/lib/core-registry-native'
import { STOCK_OPERATOR_INVITATION_ENABLED } from '@/lib/stock-operator-protocol'
import { STOCK_MEMBERSHIP_RUNTIME_ENABLED } from '@/lib/stock-membership-protocol'
import { ACTIVE_STOCK_ORIGIN } from '@/lib/stock-active-protocol'

const uuid = z.uuid()
const role = z.enum(['admin', 'staff', 'produksi'])
const email = z.string().trim().toLowerCase().max(254).pipe(z.email())
const invitation = z.object({
  companyId: uuid, instanceId: uuid, commandId: uuid, email, role,
}).strict()
const sent = z.object({
  status: z.enum(['ready', 'sent']), inviteId: uuid, companyId: uuid,
  recipient: email, companyName: z.string().min(2).max(100), role,
  expiresAt: z.iso.datetime({ offset: true }),
}).strict()
const view = z.object({
  companyId: uuid, instanceId: uuid, companyName: z.string().min(2).max(100),
  availableSeats: z.number().int().min(0).max(2), canInvite: z.boolean(),
  invitations: z.array(z.object({
    inviteId: uuid, commandId: uuid, email: email.nullable(), role, expiresAt: z.iso.datetime({ offset: true }),
    state: z.enum(['reserved', 'claimed', 'canceled', 'expired', 'activated']), sent: z.boolean(),
  }).strict()).max(20),
}).strict()
const terminal = z.object({ status: z.enum(['activated','canceled','expired']), inviteId: uuid, companyId: uuid }).strict()
const created = z.object({
  status: z.enum(['reserved','claimed','activated','canceled','expired']), inviteId: uuid,
  companyId: uuid, instanceId: uuid, commandId: uuid, role, expiresAt: z.iso.datetime({ offset: true }),
}).strict()
export type StockOperatorOwnerView = z.infer<typeof view>
export type StockOperatorOwnerResult = 'sent' | 'closed' | 'denied' | 'unconfirmed' | 'full' | 'duplicate'
  | 'activated' | 'canceled' | 'expired'

const enabled = () => STOCK_OPERATOR_INVITATION_ENABLED && STOCK_MEMBERSHIP_RUNTIME_ENABLED
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const escape = (text: string) => text.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

async function authenticate() {
  const client = await createClient()
  const actor = await verifyNativeCoreSession(client)
  if (!actor.customer || Date.parse(actor.until) <= Date.now()) throw new Error('STOCK_OPERATOR_OWNER_DENIED')
  async function current() {
    const latest = await verifyNativeCoreSession(client)
    if (!latest.customer || latest.subject !== actor.subject || latest.session !== actor.session ||
        Math.min(Date.parse(actor.until), Date.parse(latest.until)) <= Date.now()) throw new Error('STOCK_OPERATOR_OWNER_DENIED')
    return { ...latest, until: new Date(Math.min(Date.parse(actor.until), Date.parse(latest.until))).toISOString() }
  }
  return { client, actor, current }
}

export async function readStockOperatorOwnerView(companyId: unknown): Promise<StockOperatorOwnerView | null> {
  if (!enabled() || !uuid.safeParse(companyId).success) return null
  try {
    const { client, current } = await authenticate()
    const response = await client.rpc('core_stock_operator_owner_view', { p_company: companyId })
      .abortSignal(AbortSignal.timeout(2500))
    const value = view.safeParse(response.data)
    await current()
    return !response.error && value.success && value.data.companyId === companyId ? value.data : null
  } catch { return null }
}

const WEBZOKA_LOGO_URL = 'https://hub.webzoka.com/webzoka-mark.png'
const ROLE_LABELS = {
  admin: 'Admin operasional',
  staff: 'Staf',
  produksi: 'Produksi',
} as const

function buildStockOperatorInviteEmail(input: {
  companyName: string
  recipient: string
  role: keyof typeof ROLE_LABELS
  expires: string
  linkHref: string
}) {
  const company = escape(input.companyName)
  const recipient = escape(input.recipient)
  const roleLabel = ROLE_LABELS[input.role]
  const expires = escape(input.expires)
  const href = escape(input.linkHref)
  const preheader = escape(
    `Undangan bergabung ke tim ${input.companyName} sebagai ${roleLabel} di Webzoka Business.`
  )

  const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Undangan Webzoka Business untuk ${company}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f7fb;color:#10213f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f5f7fb;margin:0;padding:0;">
    <tr>
      <td align="center" style="padding:28px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;border-collapse:separate;border-spacing:0;overflow:hidden;">
          <tr>
            <td style="height:4px;background-color:#1769e0;border-radius:15px 15px 0 0;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:20px 24px 18px;border-bottom:1px solid #e2e8f0;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td width="48" valign="middle" style="padding-right:12px;">
                    <div style="width:44px;height:44px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:4px;box-sizing:border-box;">
                      <img src="${WEBZOKA_LOGO_URL}" width="34" height="34" alt="Webzoka" style="display:block;width:34px;height:34px;border:0;outline:none;text-decoration:none;border-radius:6px;">
                    </div>
                  </td>
                  <td valign="middle">
                    <div style="font-size:16px;font-weight:700;line-height:1.2;color:#0d1d39;">Webzoka</div>
                    <div style="font-size:12px;font-weight:500;line-height:1.3;color:#475569;margin-top:2px;">Business</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 24px 22px;">
              <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1769e0;">Undangan Tim</p>
              <h1 style="margin:0 0 12px;font-size:23px;font-weight:700;line-height:1.25;color:#10213f;">Anda diundang ke ${company}</h1>
              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#475569;">Pemilik usaha mengundang Anda bergabung ke ruang kerja Webzoka Business. Gunakan akun Webzoka dengan email <strong style="color:#10213f;">${recipient}</strong> untuk menerima undangan ini.</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;border-spacing:0;margin:0 0 22px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;line-height:1.5;">
                      <tr>
                        <td width="92" valign="top" style="padding:4px 8px 4px 0;color:#475569;white-space:nowrap;">Usaha</td>
                        <td valign="top" style="padding:4px 0;font-weight:700;color:#10213f;">${company}</td>
                      </tr>
                      <tr>
                        <td width="92" valign="top" style="padding:4px 8px 4px 0;color:#475569;white-space:nowrap;">Peran</td>
                        <td valign="top" style="padding:4px 0;font-weight:700;color:#10213f;">${roleLabel}</td>
                      </tr>
                      <tr>
                        <td width="92" valign="top" style="padding:4px 8px 4px 0;color:#475569;white-space:nowrap;">Email</td>
                        <td valign="top" style="padding:4px 0;color:#10213f;overflow-wrap:anywhere;">${recipient}</td>
                      </tr>
                      <tr>
                        <td width="92" valign="top" style="padding:4px 8px 4px 0;color:#475569;white-space:nowrap;">Berlaku</td>
                        <td valign="top" style="padding:4px 0;font-weight:600;color:#10213f;">Hingga ${expires} WIB</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
                <tr>
                  <td align="center" style="border-radius:10px;background-color:#1769e0;">
                    <a href="${href}" style="display:inline-block;padding:14px 26px;font-size:15px;font-weight:700;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:10px;">Terima undangan Business</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#475569;">Saat membuka tautan, masuk atau daftar menggunakan email di atas lalu verifikasi email Anda sebelum melanjutkan.</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e2e8f0;">
                <tr>
                  <td style="padding-top:16px;font-size:13px;line-height:1.6;color:#526277;">
                    Pemilik usaha tetap mengelola langganan dan tagihan. Jika Anda tidak mengenal usaha ini, abaikan email ini.
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
          <tr>
            <td align="center" style="padding:18px 12px 4px;font-size:12px;line-height:1.6;color:#526277;">
              Dikirim oleh Webzoka Business atas permintaan pemilik usaha ${company}.<br>
              Webzoka tidak pernah meminta kata sandi melalui email.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const text = [
    `Undangan tim Webzoka Business untuk ${input.companyName}`,
    '',
    `Pemilik usaha mengundang Anda bergabung sebagai ${roleLabel}.`,
    `Email penerima: ${input.recipient}`,
    `Berlaku hingga: ${input.expires} WIB`,
    '',
    'Buka tautan berikut untuk menerima undangan:',
    input.linkHref,
    '',
    'Masuk atau daftar dengan alamat email di atas lalu verifikasi email sebelum melanjutkan.',
    'Pemilik usaha tetap mengelola langganan dan tagihan. Abaikan email ini jika Anda tidak mengenal usaha tersebut.',
  ].join('\n')

  return { html, text }
}

/** A replay derives the same capability from the existing key and exact command.
 * Only its digest reaches the database. Provider idempotency binds the frozen
 * recipient, Company name, role, deadline, and invitation ID to one email.
 */
export async function inviteStockOperator(input: unknown): Promise<StockOperatorOwnerResult> {
  if (!enabled()) return 'closed'
  const selected = invitation.safeParse(input)
  const signingKey = process.env.WEBZOKA_PROVISIONING_SECRET
  const apiKey = process.env.RESEND_API_KEY
  if (!selected.success) return 'denied'
  if (!signingKey || signingKey.length < 32 || !apiKey) return 'closed'
  let attempted = false
  try {
    const fields = selected.data
    const { actor, current } = await authenticate()
    const capability = createHmac('sha256', signingKey).update(JSON.stringify([
      'webzoka.stock.operator.invitation.v1', actor.subject, fields.companyId, fields.instanceId,
      fields.commandId, fields.email, fields.role,
    ])).digest('base64url')
    const admin = createAdminClient()
    attempted = true
    const result = await admin.rpc('core_stock_operator_invite', {
      p_actor: actor.subject, p_session: actor.session, p_until: actor.until,
      p_company: fields.companyId, p_instance: fields.instanceId, p_command: fields.commandId,
      p_role: fields.role, p_email_hash: hash(fields.email), p_secret_hash: hash(capability),
    }).abortSignal(AbortSignal.timeout(2500))
    if (result.error) return 'unconfirmed'
    for (const status of ['full','duplicate'] as const) {
      if (result.data?.status === status && Object.keys(result.data).length === 1) return status
    }
    const reserved = created.parse(result.data)
    if (reserved.companyId !== fields.companyId || reserved.instanceId !== fields.instanceId ||
        reserved.commandId !== fields.commandId || reserved.role !== fields.role) return 'unconfirmed'
    if (['activated','canceled','expired'].includes(reserved.status)) return reserved.status as 'activated' | 'canceled' | 'expired'
    const fresh = await current()
    const snapshot = await admin.rpc('core_stock_operator_mail', {
      p_actor: fresh.subject, p_session: fresh.session, p_until: fresh.until,
      p_company: fields.companyId, p_invite: reserved.inviteId, p_email: fields.email,
    }).abortSignal(AbortSignal.timeout(2500))
    if (snapshot.error) return 'unconfirmed'
    const stopped = terminal.safeParse(snapshot.data)
    if (stopped.success && stopped.data.inviteId === reserved.inviteId && stopped.data.companyId === fields.companyId) return stopped.data.status
    const message = sent.parse(snapshot.data)
    if (message.inviteId !== reserved.inviteId || message.companyId !== fields.companyId ||
        message.recipient !== fields.email || message.role !== fields.role || Date.parse(message.expiresAt) <= Date.now()) return 'unconfirmed'
    await current()
    if (message.status === 'sent') return 'sent'
    const link = new URL('/invite/stock', ACTIVE_STOCK_ORIGIN)
    link.hash = new URLSearchParams({ inviteId: message.inviteId, secret: capability }).toString()
    const expires = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date(message.expiresAt))
    const rendered = buildStockOperatorInviteEmail({
      companyName: message.companyName,
      recipient: message.recipient,
      role: message.role,
      expires,
      linkHref: link.href,
    })
    const body = {
      from: process.env.RESEND_FROM_EMAIL ?? 'Webzoka Business <noreply@webzoka.com>',
      to: message.recipient,
      replyTo: 'hello@webzoka.com',
      subject: `Undangan tim Webzoka Business untuk ${message.companyName}`,
      html: rendered.html,
      text: rendered.text,
    }
    const options = { idempotencyKey: 'stock-operator-invite/' + message.inviteId, signal: AbortSignal.timeout(5000) }
    const delivery = await new Resend(apiKey).emails.send(body, options)
    if (delivery.error || !delivery.data?.id) return 'unconfirmed'
    const latest = await current()
    const ack = await admin.rpc('core_stock_operator_mail', {
      p_actor: latest.subject, p_session: latest.session, p_until: latest.until,
      p_company: fields.companyId, p_invite: reserved.inviteId, p_email: fields.email, p_provider_id: delivery.data.id,
    }).abortSignal(AbortSignal.timeout(2500))
    if (ack.error) return 'unconfirmed'
    const closed = terminal.safeParse(ack.data)
    if (closed.success && closed.data.inviteId === reserved.inviteId && closed.data.companyId === fields.companyId) return closed.data.status
    const receipt = sent.safeParse(ack.data)
    return receipt.success && receipt.data.status === 'sent' && receipt.data.inviteId === reserved.inviteId &&
      receipt.data.recipient === fields.email && receipt.data.companyId === fields.companyId ? 'sent' : 'unconfirmed'
  } catch { return attempted ? 'unconfirmed' : 'denied' }
}

export async function cancelStockOperatorInvitation(input: unknown): Promise<StockOperatorOwnerResult> {
  if (!enabled()) return 'closed'
  const selected = z.object({ companyId: uuid, inviteId: uuid, commandId: uuid }).strict().safeParse(input)
  if (!selected.success) return 'denied'
  try {
    const { actor } = await authenticate()
    const response = await createAdminClient().rpc('core_stock_operator_cancel_invite', {
      p_actor: actor.subject, p_session: actor.session, p_until: actor.until, p_company: selected.data.companyId,
      p_invite: selected.data.inviteId, p_command: selected.data.commandId,
    }).abortSignal(AbortSignal.timeout(2500))
    const value = terminal.safeParse(response.data)
    if (response.error || !value.success || value.data.companyId !== selected.data.companyId ||
        value.data.inviteId !== selected.data.inviteId) return 'unconfirmed'
    if (value.data.status === 'canceled' || value.data.status === 'expired') {
      const inviteId = value.data.inviteId
      after(async () => { await deliverStockOperatorClosure(inviteId) })
    }
    return value.data.status
  } catch { return 'unconfirmed' }
}
