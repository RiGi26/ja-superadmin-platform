import 'server-only'

import type { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  CoreE1AuditLogListSchema,
  CoreE1CompanyDetailSchema,
  CoreE1CompanyListSchema,
  CoreE1InvoiceListSchema,
  CoreE1OpsMonitorSchema,
  CoreE1OverviewSchema,
  CoreE1SystemPostureSchema,
  resolveSuperadminDataSource,
  type CoreE1AuditLogList,
  type CoreE1CompanyDetail,
  type CoreE1CompanyList,
  type CoreE1InvoiceList,
  type CoreE1OpsMonitor,
  type CoreE1Overview,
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
