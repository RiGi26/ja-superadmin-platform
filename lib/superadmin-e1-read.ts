import 'server-only'

import type { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  CoreE1AuditLogListSchema,
  CoreE1AuditLogListV2Schema,
  CoreE1AuthorityOutboxListSchema,
  CoreE1AuthUserLookupSchema,
  CoreE1CompanyDetailSchema,
  CoreE1CompanyListSchema,
  CoreE1GlobalLookupSchema,
  CoreE1InvoiceListSchema,
  CoreE1InvoiceListV2Schema,
  CoreE1LmsInstanceMapSchema,
  CoreE1OperatorListV2Schema,
  CoreE1OperatorMutationResultSchema,
  CoreE1OpsMonitorSchema,
  CoreE1OverviewSchema,
  CoreE1SubscriptionListSchema,
  CoreE1SystemPostureSchema,
  resolveSuperadminDataSource,
  type CoreE1AuditLogList,
  type CoreE1AuditLogListV2,
  type CoreE1AuthorityOutboxItem,
  type CoreE1AuthUserLookup,
  type CoreE1CompanyDetail,
  type CoreE1CompanyList,
  type CoreE1GlobalLookup,
  type CoreE1InvoiceList,
  type CoreE1InvoiceListV2,
  type CoreE1LmsInstanceMapItem,
  type CoreE1OperatorMutationResult,
  type CoreE1OperatorV2,
  type CoreE1OpsMonitor,
  type CoreE1Overview,
  type CoreE1SubscriptionList,
  type CoreE1SystemPosture,
} from '@/lib/superadmin-e1-schemas'

export { resolveSuperadminDataSource, extractSupabaseHost, CORE_E1_HOST } from '@/lib/superadmin-e1-schemas'

export type CoreE1ReadResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; missingRpc: boolean }

export function isCoreE1Mode(): boolean {
  return resolveSuperadminDataSource() === 'core_e1'
}

async function callCoreE1Rpc<T>(
  rpcName: string,
  params: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<CoreE1ReadResult<T>> {
  try {
    const admin = createAdminClient()
    const { data, error } = await admin.rpc(rpcName, params)
    if (error) {
      const msg = error.message || 'Core E1 RPC gagal.'
      const missingRpc =
        error.code === 'PGRST202' ||
        error.code === '42883' ||
        /could not find the function|does not exist/i.test(msg)
      return { ok: false, error: msg, missingRpc }
    }
    const parsed = schema.safeParse(data)
    if (!parsed.success) {
      return {
        ok: false,
        error: `Kontrak respons ${rpcName} tidak cocok.`,
        missingRpc: false,
      }
    }
    return { ok: true, data: parsed.data }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menghubungi Core E1.',
      missingRpc: false,
    }
  }
}

export async function readCoreE1Overview(actorId: string): Promise<CoreE1ReadResult<CoreE1Overview>> {
  return callCoreE1Rpc('sa_e1_dashboard_overview', { p_actor: actorId }, CoreE1OverviewSchema)
}

export async function readCoreE1Companies(
  actorId: string,
  filters: { search?: string; product?: string; status?: string; page?: number; pageSize?: number } = {},
): Promise<CoreE1ReadResult<CoreE1CompanyList>> {
  const limit = Math.min(Math.max(filters.pageSize ?? 20, 1), 100)
  const page = Math.max(filters.page ?? 1, 1)
  return callCoreE1Rpc(
    'sa_e1_list_companies',
    {
      p_actor: actorId,
      p_search: filters.search ?? '',
      p_product: filters.product ?? '',
      p_status: filters.status ?? '',
      p_limit: limit,
      p_offset: (page - 1) * limit,
    },
    CoreE1CompanyListSchema,
  )
}

export async function readCoreE1CompanyDetail(
  actorId: string,
  companyId: string,
): Promise<CoreE1ReadResult<CoreE1CompanyDetail | null>> {
  return callCoreE1Rpc(
    'sa_e1_company_detail',
    { p_actor: actorId, p_company_id: companyId },
    CoreE1CompanyDetailSchema.nullable(),
  )
}

export async function readCoreE1Invoices(
  actorId: string,
  filters: { product?: string; status?: string; page?: number; pageSize?: number } = {},
): Promise<CoreE1ReadResult<CoreE1InvoiceList>> {
  const limit = Math.min(Math.max(filters.pageSize ?? 50, 1), 100)
  const page = Math.max(filters.page ?? 1, 1)
  return callCoreE1Rpc(
    'sa_e1_list_invoices',
    {
      p_actor: actorId,
      p_product: filters.product ?? '',
      p_status: filters.status ?? '',
      p_limit: limit,
      p_offset: (page - 1) * limit,
    },
    CoreE1InvoiceListSchema,
  )
}

export async function readCoreE1OpsMonitor(
  actorId: string,
  limit = 50,
): Promise<CoreE1ReadResult<CoreE1OpsMonitor>> {
  return callCoreE1Rpc(
    'sa_e1_ops_monitor',
    { p_actor: actorId, p_limit: Math.min(Math.max(limit, 1), 100) },
    CoreE1OpsMonitorSchema,
  )
}

export async function readCoreE1AuditLogs(
  actorId: string,
  filters: { page?: number; pageSize?: number } = {},
): Promise<CoreE1ReadResult<CoreE1AuditLogList>> {
  const limit = Math.min(Math.max(filters.pageSize ?? 50, 1), 100)
  const page = Math.max(filters.page ?? 1, 1)
  return callCoreE1Rpc(
    'sa_e1_list_audit_logs',
    { p_actor: actorId, p_limit: limit, p_offset: (page - 1) * limit },
    CoreE1AuditLogListSchema,
  )
}

export async function readCoreE1SystemPosture(
  actorId: string,
): Promise<CoreE1ReadResult<CoreE1SystemPosture>> {
  return callCoreE1Rpc('sa_e1_system_posture', { p_actor: actorId }, CoreE1SystemPostureSchema)
}

export async function readCoreE1Subscriptions(
  actorId: string,
  filters: { product?: string; status?: string; page?: number; pageSize?: number } = {},
): Promise<CoreE1ReadResult<CoreE1SubscriptionList>> {
  const limit = Math.min(Math.max(filters.pageSize ?? 25, 1), 100)
  const page = Math.max(filters.page ?? 1, 1)
  return callCoreE1Rpc(
    'sa_e1_list_subscriptions',
    {
      p_actor: actorId,
      p_product: filters.product ?? '',
      p_status: filters.status ?? '',
      p_limit: limit,
      p_offset: (page - 1) * limit,
    },
    CoreE1SubscriptionListSchema,
  )
}

export async function readCoreE1InvoicesV2(
  actorId: string,
  filters: {
    product?: string
    status?: string
    mode?: string
    search?: string
    page?: number
    pageSize?: number
  } = {},
): Promise<CoreE1ReadResult<CoreE1InvoiceListV2>> {
  const limit = Math.min(Math.max(filters.pageSize ?? 25, 1), 100)
  const page = Math.max(filters.page ?? 1, 1)
  return callCoreE1Rpc(
    'sa_e1_list_invoices_v2',
    {
      p_actor: actorId,
      p_product: filters.product ?? '',
      p_status: filters.status ?? '',
      p_mode: filters.mode ?? '',
      p_search: filters.search ?? '',
      p_limit: limit,
      p_offset: (page - 1) * limit,
    },
    CoreE1InvoiceListV2Schema,
  )
}

export async function readCoreE1AuditLogsV2(
  actorId: string,
  filters: {
    action?: string
    outcome?: string
    targetType?: string
    search?: string
    page?: number
    pageSize?: number
  } = {},
): Promise<CoreE1ReadResult<CoreE1AuditLogListV2>> {
  const limit = Math.min(Math.max(filters.pageSize ?? 25, 1), 1000)
  const page = Math.max(filters.page ?? 1, 1)
  return callCoreE1Rpc(
    'sa_e1_list_audit_logs_v2',
    {
      p_actor: actorId,
      p_action: filters.action ?? '',
      p_outcome: filters.outcome ?? '',
      p_target_type: filters.targetType ?? '',
      p_search: filters.search ?? '',
      p_limit: limit,
      p_offset: (page - 1) * limit,
    },
    CoreE1AuditLogListV2Schema,
  )
}

export async function readCoreE1CompanyAuthorityOutbox(
  actorId: string,
  companyId: string,
  limit = 20,
): Promise<CoreE1ReadResult<CoreE1AuthorityOutboxItem[]>> {
  return callCoreE1Rpc(
    'sa_e1_company_authority_outbox',
    {
      p_actor: actorId,
      p_company_id: companyId,
      p_limit: Math.min(Math.max(limit, 1), 100),
    },
    CoreE1AuthorityOutboxListSchema,
  )
}

export async function readCoreE1GlobalLookup(
  actorId: string,
  query: string,
  limit = 10,
): Promise<CoreE1ReadResult<CoreE1GlobalLookup>> {
  return callCoreE1Rpc(
    'sa_e1_global_lookup',
    {
      p_actor: actorId,
      p_query: query.trim().slice(0, 100),
      p_limit: Math.min(Math.max(limit, 1), 20),
    },
    CoreE1GlobalLookupSchema,
  )
}

export async function readCoreE1OperatorsV2(
  actorId: string,
): Promise<CoreE1ReadResult<CoreE1OperatorV2[]>> {
  return callCoreE1Rpc('sa_e1_list_operators_v2', { p_actor: actorId }, CoreE1OperatorListV2Schema)
}

export async function findCoreE1AuthUserByEmail(
  actorId: string,
  email: string,
): Promise<CoreE1ReadResult<CoreE1AuthUserLookup | null>> {
  return callCoreE1Rpc(
    'sa_e1_find_auth_user_by_email',
    { p_actor: actorId, p_email: email.trim().toLowerCase() },
    CoreE1AuthUserLookupSchema.nullable(),
  )
}

export async function upsertCoreE1Operator(
  actorId: string,
  input: { targetSubject: string; role: 'superadmin' | 'ops_readonly'; label: string; reason: string },
): Promise<CoreE1ReadResult<CoreE1OperatorMutationResult>> {
  return callCoreE1Rpc(
    'sa_e1_upsert_operator',
    {
      p_actor: actorId,
      p_target_subject: input.targetSubject,
      p_role: input.role,
      p_label: input.label.trim(),
      p_reason: input.reason.trim(),
    },
    CoreE1OperatorMutationResultSchema,
  )
}

export async function setCoreE1OperatorActive(
  actorId: string,
  input: { targetSubject: string; isActive: boolean; reason: string },
): Promise<CoreE1ReadResult<CoreE1OperatorMutationResult>> {
  return callCoreE1Rpc(
    'sa_e1_set_operator_active',
    {
      p_actor: actorId,
      p_target_subject: input.targetSubject,
      p_is_active: input.isActive,
      p_reason: input.reason.trim(),
    },
    CoreE1OperatorMutationResultSchema,
  )
}

export async function readCoreE1LmsInstanceMap(
  actorId: string,
): Promise<CoreE1ReadResult<CoreE1LmsInstanceMapItem[]>> {
  return callCoreE1Rpc('sa_e1_lms_instance_map', { p_actor: actorId }, CoreE1LmsInstanceMapSchema)
}

export async function recordCoreE1Audit(input: {
  actorId: string
  action: string
  targetType: string
  targetId: string
  reason: string
  outcome: 'ok' | 'noop' | 'denied' | 'failed'
  metadata?: Record<string, unknown>
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const admin = createAdminClient()
    const { data, error } = await admin.rpc('sa_e1_record_audit', {
      p_actor: input.actorId,
      p_action: input.action,
      p_target_type: input.targetType,
      p_target_id: input.targetId,
      p_reason: input.reason,
      p_outcome: input.outcome,
      p_metadata: input.metadata ?? {},
    })
    if (error || typeof data !== 'string') {
      return { ok: false, error: error?.message || 'Gagal menulis audit log.' }
    }
    return { ok: true, id: data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal menulis audit log.' }
  }
}
