import { isActiveStockUuid } from './stock-active-protocol'

export const STOCK_AUTHORITY_EVENT_TYPES = [
  'session_revoked',
  'subject_revoked',
  'member_revoked',
  'owner_revoked',
  'role_changed',
  'company_suspended',
  'company_cancelled',
  'plan_changed',
  'company_updated',
] as const

export type StockAuthorityEventType = (typeof STOCK_AUTHORITY_EVENT_TYPES)[number]

export type StockAuthorityEvent = Readonly<{
  kind: 'stock_authority_event_v1'
  eventId: string
  eventType: StockAuthorityEventType
  companyId: string | null
  instanceId: string | null
  membershipId: string | null
  coreSubject: string | null
  coreSessionId: string | null
  minRevision: number | null
  occurredAt: string
}>

export type StockAuthorityReceipt = Readonly<{
  status: 'applied'
  eventId: string
  eventType: StockAuthorityEventType
  affectedLeases: number
  affectedSessions: number
  appliedAt: string
}>

const EVENT_KEYS = [
  'companyId', 'coreSessionId', 'coreSubject', 'eventId', 'eventType',
  'instanceId', 'kind', 'membershipId', 'minRevision', 'occurredAt',
].sort().join(',')

const RECEIPT_KEYS = [
  'affectedLeases', 'affectedSessions', 'appliedAt', 'eventId', 'eventType', 'status',
].sort().join(',')

const TYPE_SET = new Set<string>(STOCK_AUTHORITY_EVENT_TYPES)
const ISO_TS = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nullableUuid(value: unknown): value is string | null {
  return value === null || isActiveStockUuid(value)
}

function nullablePositiveInt(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1)
}

export function stockAuthorityPushEnabled(): boolean {
  return process.env.STOCK_AUTHORITY_PUSH_ENABLED === 'true'
}

export function parseStockAuthorityEvent(value: unknown): StockAuthorityEvent {
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== EVENT_KEYS ||
      value.kind !== 'stock_authority_event_v1' ||
      !isActiveStockUuid(value.eventId) ||
      typeof value.eventType !== 'string' || !TYPE_SET.has(value.eventType) ||
      !nullableUuid(value.companyId) || !nullableUuid(value.instanceId) ||
      !nullableUuid(value.membershipId) || !nullableUuid(value.coreSubject) ||
      !nullableUuid(value.coreSessionId) || !nullablePositiveInt(value.minRevision) ||
      typeof value.occurredAt !== 'string' || !ISO_TS.test(value.occurredAt) ||
      !Number.isFinite(Date.parse(value.occurredAt)) ||
      Date.parse(value.occurredAt) > Date.now() + 5000) {
    throw new Error('STOCK_AUTHORITY_EVENT_INVALID')
  }
  const eventType = value.eventType as StockAuthorityEventType
  if ((eventType === 'session_revoked' && (!value.coreSessionId || !value.coreSubject)) ||
      (eventType === 'subject_revoked' && !value.coreSubject) ||
      (eventType === 'member_revoked' && (!value.companyId || !value.instanceId || !value.membershipId || !value.coreSubject)) ||
      (eventType === 'owner_revoked' && (!value.companyId || !value.instanceId || !value.membershipId)) ||
      (eventType === 'role_changed' && (!value.companyId || !value.instanceId || !value.membershipId || !value.coreSubject || value.minRevision === null)) ||
      (['company_suspended', 'company_cancelled', 'plan_changed', 'company_updated'].includes(eventType) && (!value.companyId || !value.instanceId))) {
    throw new Error('STOCK_AUTHORITY_EVENT_SCOPE_INVALID')
  }
  return Object.freeze({
    kind: 'stock_authority_event_v1',
    eventId: value.eventId as string,
    eventType,
    companyId: value.companyId as string | null,
    instanceId: value.instanceId as string | null,
    membershipId: value.membershipId as string | null,
    coreSubject: value.coreSubject as string | null,
    coreSessionId: value.coreSessionId as string | null,
    minRevision: value.minRevision as number | null,
    occurredAt: value.occurredAt as string,
  })
}

export function parseStockAuthorityReceipt(value: unknown, event: StockAuthorityEvent): StockAuthorityReceipt {
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== RECEIPT_KEYS ||
      value.status !== 'applied' || value.eventId !== event.eventId || value.eventType !== event.eventType ||
      typeof value.affectedLeases !== 'number' || !Number.isSafeInteger(value.affectedLeases) || value.affectedLeases < 0 ||
      typeof value.affectedSessions !== 'number' || !Number.isSafeInteger(value.affectedSessions) || value.affectedSessions < 0 ||
      typeof value.appliedAt !== 'string' || !ISO_TS.test(value.appliedAt) || !Number.isFinite(Date.parse(value.appliedAt))) {
    throw new Error('STOCK_AUTHORITY_RECEIPT_INVALID')
  }
  return Object.freeze({
    status: 'applied',
    eventId: value.eventId as string,
    eventType: value.eventType as StockAuthorityEventType,
    affectedLeases: value.affectedLeases,
    affectedSessions: value.affectedSessions,
    appliedAt: value.appliedAt,
  })
}
