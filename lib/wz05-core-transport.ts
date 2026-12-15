import 'server-only'

import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { wz06RenewalRuntime } from '@/lib/wz05-trial-offer'
import postgres from 'postgres'
import { hostedBasicEnabled } from '@/lib/wz05-hosted'

type PreparationArguments = {
  p_core_subject: string
  p_core_session: string
  p_stock_subject: string
  p_stock_session: string
  p_verified_until: string
  p_company: string
  p_instance: string
  p_command: string
}
type Pending = Promise<{ trusted: boolean; data: unknown }[]> & { cancel(): void }
type Executor = { unsafe(statement: string, parameters: (string | number)[]): Pending }
type Driver = (url: string, options: Record<string, unknown>) => Executor
const coreRealm = 'https://mcvekinhgcqygfddyifs.supabase.co'
const codespace = 'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp'
const host = 'aws-0-ap-northeast-2.pooler.supabase.com'
const executorRole = (hosted: boolean) => hosted ? 'wz05_hosted_basic_executor' : 'wz02_basic_core_executor'
const root = '/workspaces/wz02-dev-uat'
const authorizationEnd = Date.parse('2026-12-25T09:27:00Z')
const fingerprint = '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA'
const nativeArguments = '($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::timestamptz,$6::uuid,$7::uuid,$8::uuid'
const operations = {
  hostedSelect: 'hosted_basic_access($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::timestamptz,$7::bigint,$8::uuid,$9::timestamptz,$10::uuid,NULL,NULL,NULL)',
  hostedAuthorize: 'hosted_basic_access($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::timestamptz,$7::bigint,NULL,NULL,NULL,$8::uuid,$9::uuid,$10::bigint)',
  closedOrder: 'closed_basic_invoice($1::text,NULL,NULL,NULL,NULL)',
  closedOwned: 'closed_basic_invoice(NULL,$1::uuid,$2::uuid,$3::uuid,NULL)',
  reconcileClosed: 'closed_basic_invoice($1::text,NULL,NULL,NULL,$2::uuid)',
  hostedOrigin: 'hosted_basic_origin($1::uuid,$2::uuid,$3::uuid,$4::uuid)',
  hostedConfirm: 'confirm_hosted_basic' + nativeArguments + ',$9::text::jsonb,$10::timestamptz)',
  prepareOwner: 'prepare_stock_owner' + nativeArguments + ')',
  confirmOwner: 'confirm_stock_owner' + nativeArguments + ',$9::text::jsonb)',
  claimOrder: 'claim_sandbox_order($1::uuid,$2::uuid,$3::timestamptz,$4::uuid)',
  claimProOrder: 'claim_pro_sandbox_order($1::uuid,$2::uuid,$3::timestamptz,$4::uuid)',
  saveCheckout: 'save_sandbox_checkout($1::text,$2::text)',
  invoice: 'sandbox_invoice($1::text)',
  ownedInvoice: 'sandbox_owned_invoice($1::uuid,$2::uuid,$3::uuid)',
  recordPayment: 'record_sandbox_payment($1::text,$2::text,$3::text,$4::integer)',
  claimActivation: 'claim_activation($1::uuid)',
  acknowledgeActivation: 'ack_activation($1::uuid,$2::text::jsonb)',
} as const
const renewalOperations = {
  claimRenewal: 'claim_order($1::uuid,$2::uuid,$3::timestamptz,$4::uuid,$5::uuid)',
  saveRenewalCheckout: 'save_checkout($1::text,$2::text)',
  renewalOrder: 'lookup_order($1::text)',
  ownedRenewalOrder: 'owned_order($1::uuid,$2::uuid,$3::uuid)',
  recordRenewal: 'record_status($1::text,$2::text::jsonb)',
  claimRenewalActivation: 'claim_activation($1::uuid)',
  ackRenewalActivation: 'ack_activation($1::uuid,$2::text::jsonb)',
} as const
let installed: { url: string; executor: Executor } | undefined

export function isWz05CoreRealm() {
  return process.env.NEXT_PUBLIC_SUPABASE_URL === coreRealm
}

export function wz05RetainedCodespaceActive() {
  return isWz05CoreRealm() && process.env.CODESPACE_NAME === codespace && Date.now() < authorizationEnd
}
export function wz05CorePreparationEnabled() {
  return hostedBasicEnabled() || isWz05CoreRealm() && process.env.CODESPACE_NAME === codespace &&
    process.env.WEBZOKA_HUB_APP_URL === 'http://localhost:3000' && Date.now() < authorizationEnd
}

function codespaceDriver() {
  const stock = root + '/apps-current/stock'
  const load = createRequire(stock + '/package.json')
  const pkg: unknown = JSON.parse(readFileSync(stock + '/node_modules/postgres/package.json', 'utf8'))
  if (!pkg || typeof pkg !== 'object' || !('version' in pkg) || pkg.version !== '3.4.9' ||
      load.resolve('postgres') !== stock + '/node_modules/postgres/cjs/src/index.js') {
    throw new Error('WZ05_CORE_EXECUTOR_DENIED')
  }
  return load('postgres') as Driver
}

function getExecutor(): Executor {
  const hosted = hostedBasicEnabled()
  const role = executorRole(hosted)
  const url = hosted ? process.env.WZ05_HOSTED_DATABASE_URL : process.env.WZ02_CORE_DATABASE_URL
  if (!url || !wz05CorePreparationEnabled()) throw new Error('WZ05_CORE_EXECUTOR_DENIED')
  const address = new URL(url)
  if (address.protocol !== 'postgresql:' || address.hostname !== host || address.port !== '5432' ||
      address.pathname !== '/postgres' || address.search || address.hash ||
      decodeURIComponent(address.username) !== role + '.mcvekinhgcqygfddyifs' ||
      !/^[a-f0-9]{64}$/.test(address.password)) throw new Error('WZ05_CORE_EXECUTOR_DENIED')
  if (installed) {
    if (installed.url !== url) throw new Error('WZ05_CORE_EXECUTOR_DENIED')
    return installed.executor
  }
  const cert = new X509Certificate(hosted ? Buffer.from(process.env.WZ05_HOSTED_CA_BASE64!, 'base64')
    : readFileSync(root + '/ops/core-pooler-ca.crt'))
  if (cert.fingerprint256 !== fingerprint) throw new Error('WZ05_CORE_EXECUTOR_DENIED')
  const ca = cert.toString()
  const driver = hosted ? postgres as unknown as Driver : codespaceDriver()
  const executor = driver(url, {
    ssl: { ca, servername: host, rejectUnauthorized: true }, prepare: false, max: 1, connect_timeout: 3,
    idle_timeout: 10, max_lifetime: 120, fetch_types: false, debug: false, onnotice: () => {},
    connection: { application_name: 'wz05_core', statement_timeout: 2100, lock_timeout: 800 },
  })
  installed = { url, executor }
  return executor
}

/** Every operation uses a fixed SQL expression and separately bound parameters. */
export async function executeWz05CoreOperation(operation: keyof typeof operations | keyof typeof renewalOperations, params: (string | number)[]) {
  const signal = AbortSignal.timeout(2500)
  let pending: Pending | undefined
  const cancel = () => pending?.cancel()
  try {
    const renewal = Object.hasOwn(renewalOperations, operation)
    if (hostedBasicEnabled() ? (renewal || operation === 'claimProOrder' || operation === 'confirmOwner')
      : ['hostedOrigin', 'hostedConfirm', 'closedOrder', 'closedOwned', 'reconcileClosed', 'hostedSelect', 'hostedAuthorize'].includes(operation)) {
      throw new Error('WZ05_CORE_EXECUTOR_DENIED')
    }
    if (renewal ? !wz06RenewalRuntime() : !Object.hasOwn(operations, operation)) throw new Error('WZ05_CORE_EXECUTOR_DENIED')
    const qualified = renewal ? `wz06_lifecycle.${renewalOperations[operation as keyof typeof renewalOperations]}`
      : operation === 'acknowledgeActivation' && hostedBasicEnabled()
        ? 'wz05_fresh_hub.ack_hosted_basic($1::uuid,$2::text::jsonb)'
        : `wz05_fresh_hub.${operations[operation as keyof typeof operations]}`
    const trustedLogin = `session_user='${executorRole(hostedBasicEnabled())}' AND current_user=session_user`
    pending = getExecutor().unsafe(`SELECT ${trustedLogin} AS trusted,
      CASE WHEN ${trustedLogin} THEN ${qualified} END AS data`, params)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    const rows = await pending
    if (signal.aborted || !wz05CorePreparationEnabled() || rows.length !== 1 || rows[0].trusted !== true) {
      throw new Error('WZ05_CORE_PREPARATION_UNCONFIRMED')
    }
    return { data: rows[0].data, error: null }
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    return { data: null, error: { code: typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'UNAVAILABLE' } }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export function executeWz05CorePreparation(args: PreparationArguments, receipt?: Record<string, unknown>) {
  const params = [args.p_core_subject, args.p_core_session, args.p_stock_subject, args.p_stock_session,
    args.p_verified_until, args.p_company, args.p_instance, args.p_command]
  if (receipt === undefined) return executeWz05CoreOperation('prepareOwner', params)
  const confirmation = [...params, JSON.stringify(receipt)]
  return hostedBasicEnabled()
    ? executeWz05CoreOperation('hostedConfirm', [...confirmation, new Date(process.env.WZ05_SANDBOX_UNTIL!).toISOString()])
    : executeWz05CoreOperation('confirmOwner', confirmation)
}

// Only an explicit "unrelated workspace" result may continue to the public RPC.
export async function hostedBasicMembership(operation: 'hostedSelect' | 'hostedAuthorize', params: (string | number)[]) {
  if (!hostedBasicEnabled()) return null
  const result = await executeWz05CoreOperation(operation, params)
  if (result.error) throw new Error('WZ05_MEMBERSHIP_UNCONFIRMED')
  if (result.data === null) return null
  if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) throw new Error('WZ05_MEMBERSHIP_INVALID')
  return { data: result.data as Record<string, unknown>, error: null }
}
