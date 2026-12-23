import 'server-only'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const basicId = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2001'
const hub = 'https://hub.webzoka.com'
export const proId = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a2002'

export function duitkuSandbox(product: 'stock' | 'lms' | 'lms-pilot' = 'stock') {
  const lms = product !== 'stock'
  if (product === 'lms-pilot' && process.env.BILLING_SANDBOX_UAT_ENABLED !== 'true') throw Error('DUITKU_CLOSED')
  if (product === 'lms' && process.env.LMS_DUITKU_SANDBOX !== 'true') throw Error('DUITKU_CLOSED')
  const prices = lms ? [119000,299000] : [149000,359000]
  const pattern = lms ? /^DK-LMS-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/ : /^DK-WZ08-SUB-\d{4}-[A-F0-9]{8}-MON$/
  const merchant = process.env.DUITKU_SANDBOX_MERCHANT_CODE?.trim()
  const key = process.env.DUITKU_SANDBOX_API_KEY?.trim()
  if (!merchant || !key || process.env.DUITKU_PRODUCTION_API_KEY || process.env.DUITKU_API_KEY ||
      process.env.WEBZOKA_HUB_APP_URL !== hub) throw Error('DUITKU_CLOSED')
  const sign = (value: string) => createHmac('sha256', key).update(value).digest('hex')
  async function post(url: string, body: string, headers: Record<string,string> = {}) {
    const response = await fetch(url, { method: 'POST', body, redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', ...headers } })
    if (!response.ok) throw Error('DUITKU_UNCONFIRMED')
    return response.json()
  }
  function redirect(reference: string) {
    if (typeof reference !== 'string' || !/^[A-Za-z0-9]{1,100}$/.test(reference)) throw Error('DUITKU_REFERENCE')
    return 'https://app-sandbox.duitku.com/redirect_checkout?reference=' + reference
  }
  return {
    merchant, redirect,
    async create(order: string, email: string, amount: number) {
      if (!prices.includes(amount)) throw Error('DUITKU_AMOUNT')
      if (!pattern.test(order) || !email) throw Error('DUITKU_ORDER')
      const body = JSON.stringify({ paymentAmount: amount, merchantOrderId: order,
        productDetails: lms ? (amount === 119000 ? 'Webzoka LMS Basic bulanan' : 'Webzoka LMS Pro bulanan') : amount === 149000 ? 'Webzoka Business Basic bulanan' : 'Webzoka Business Pro bulanan', email, paymentMethod: '', expiryPeriod: 30,
        callbackUrl: hub + (lms ? '/api/lms/duitku' : '/api/billing/duitku'), returnUrl: hub + '/hub/account?view=billing' })
      const stamp = String(Date.now())
      const result = await post('https://api-sandbox.duitku.com/api/merchant/createInvoice', body, {
        'x-duitku-merchantcode': merchant, 'x-duitku-timestamp': stamp, 'x-duitku-signature-version': '2',
        'x-duitku-signature': sign(merchant + stamp + createHash('sha256').update(body).digest('hex')),
      })
      if (result.statusCode !== '00' || result.merchantCode !== merchant ||
          result.paymentUrl !== redirect(result.reference)) throw Error('DUITKU_CREATE')
      return String(result.reference)
    },
    verify(form: URLSearchParams) {
      const get = (name: string) => {
        const values = form.getAll(name)
        if (values.length !== 1 || !values[0]) throw Error('DUITKU_CALLBACK')
        return values[0]
      }
      const order = get('merchantOrderId'), reference = get('reference'), signature = get('signature')
      const code = get('resultCode')
      const publisher = form.has('publisherOrderId') ? get('publisherOrderId') : ''
      const amount = Number(get('amount'))
      if (!prices.includes(amount)) throw Error('DUITKU_AMOUNT')
      const expected = sign(merchant + amount + order + reference + get('paymentCode') + code + publisher)
      if (get('merchantCode') !== merchant || get('amount') !== String(amount) ||
          !pattern.test(order) || !/^(00|01)$/.test(code) ||
          !/^[a-f0-9]{64}$/.test(signature) || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected)))
        throw Error('DUITKU_CALLBACK')
      redirect(reference)
      return { order, reference, code, amount }
    },
    async status(order: string, reference: string, amount: number) {
      if (!prices.includes(amount)) throw Error('DUITKU_AMOUNT')
      if (!pattern.test(order)) throw Error('DUITKU_ORDER')
      const result = await post('https://sandbox.duitku.com/webapi/api/merchant/transactionStatus',
        JSON.stringify({ merchantCode: merchant, merchantOrderId: order, signature: sign(merchant + order) }))
      if (result.merchantOrderId !== order || result.reference !== reference ||
          (result.amount !== amount && result.amount !== String(amount)) ||
          !['00', '01', '02'].includes(result.statusCode)) throw Error('DUITKU_MISMATCH')
      return String(result.statusCode)
    },
  }
}
