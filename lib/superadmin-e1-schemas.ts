// Pure helpers & Zod schemas for Superadmin Core E1 read plane (safe for unit tests).
import { z } from 'zod'

export const CORE_E1_HOST = 'mcvekinhgcqygfddyifs.supabase.co'

export type SuperadminDataSource = 'core_e1' | 'legacy'

export function extractSupabaseHost(rawUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
  const value = rawUrl?.trim()
  if (!value) return null
  try {
    return new URL(value).host.toLowerCase()
  } catch {
    return null
  }
}

export function resolveSuperadminDataSource(
  env: Record<string, string | undefined> = process.env,
): SuperadminDataSource {
  const explicit = env.SUPERADMIN_DATA_SOURCE?.trim().toLowerCase()
  if (explicit === 'core_e1') return 'core_e1'
  if (explicit === 'legacy') return 'legacy'
  return extractSupabaseHost(env.NEXT_PUBLIC_SUPABASE_URL) === CORE_E1_HOST ? 'core_e1' : 'legacy'
}

export const CoreE1OverviewSchema = z.object({
  companies: z.object({
    total: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    inactive: z.number().int().nonnegative(),
    retired: z.number().int().nonnegative(),
    new_this_month: z.number().int().nonnegative(),
  }),
  business: z.object({
    total_accounts: z.number().int().nonnegative(),
    active_subscriptions: z.number().int().nonnegative(),
    trial_subscriptions: z.number().int().nonnegative(),
    expiring_7d: z.number().int().nonnegative(),
    scheduled_downgrade: z.number().int().nonnegative(),
    delivery_pending: z.number().int().nonnegative(),
  }),
  learn_pilot: z.object({
    paid_pilots: z.number().int().nonnegative(),
    pending_pilots: z.number().int().nonnegative(),
    active_reservations: z.number().int().nonnegative(),
  }),
  invoices: z.object({
    pending_count: z.number().int().nonnegative(),
    paid_30d_count: z.number().int().nonnegative(),
    paid_30d_amount: z.number().nonnegative(),
    failed_30d_count: z.number().int().nonnegative(),
  }),
  expiring_soon: z.array(
    z.object({
      company_id: z.string(),
      company_name: z.string().nullable(),
      product: z.string(),
      status: z.string(),
      ends_at: z.string().nullable(),
      plan_name: z.string().nullable(),
    }),
  ),
  pending_invoices: z.array(
    z.object({
      id: z.string(),
      company_id: z.string().nullable(),
      company_name: z.string().nullable(),
      product: z.string(),
      amount: z.number(),
      status: z.string(),
      order_ref: z.string().nullable(),
      mode: z.string().nullable(),
      payment_url: z.string().nullable(),
      created_at: z.string().nullable(),
    }),
  ),
  pending_deliveries: z.array(
    z.object({
      delivery_id: z.string(),
      invoice_id: z.string(),
      company_id: z.string(),
      company_name: z.string().nullable(),
      state: z.string(),
      expires_at: z.string().nullable(),
      last_attempt_at: z.string().nullable(),
      created_at: z.string().nullable(),
    }),
  ),
  recent_audit: z.array(
    z.object({
      id: z.string(),
      actor_role: z.string(),
      action: z.string(),
      target_type: z.string(),
      target_id: z.string(),
      outcome: z.string(),
      created_at: z.string(),
    }),
  ),
})

export const CoreE1CompanyListItemSchema = z.object({
  company_id: z.string(),
  display_name: z.string(),
  company_status: z.string(),
  created_at: z.string(),
  owner_email: z.string().nullable(),
  owner_last_sign_in_at: z.string().nullable(),
  portals: z.array(z.string()),
  stock_tenant_id: z.string().nullable(),
  stock_sub_status: z.string().nullable(),
  stock_plan_name: z.string().nullable(),
  stock_public_tier: z.string().nullable(),
  stock_expires_at: z.string().nullable(),
  stock_scheduled_plan_id: z.string().nullable(),
  stock_delivery_state: z.string().nullable(),
})

export const CoreE1CompanyListSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(CoreE1CompanyListItemSchema),
})

export const CoreE1CompanyDetailSchema = z.object({
  company: z.object({
    id: z.string(),
    display_name: z.string(),
    status: z.string(),
    revision: z.number().int().nonnegative(),
    created_at: z.string(),
    retired_at: z.string().nullable(),
  }),
  owner: z
    .object({
      membership_id: z.string(),
      core_subject: z.string(),
      email: z.string().nullable(),
      email_confirmed_at: z.string().nullable(),
      last_sign_in_at: z.string().nullable(),
      created_at: z.string().nullable(),
    })
    .nullable(),
  portals: z.array(
    z.object({
      id: z.string(),
      portal_type: z.string(),
      lifecycle_status: z.string(),
      created_at: z.string(),
    }),
  ),
  business: z
    .object({
      core_tenant_id: z.string(),
      slug: z.string().nullable(),
      status: z.string(),
      plan_tier: z.string().nullable(),
      active_seats_used: z.number().int().nonnegative(),
      subscription: z
        .object({
          id: z.string(),
          status: z.string(),
          plan_id: z.string().nullable(),
          plan_name: z.string().nullable(),
          price_monthly: z.number().nullable(),
          max_users: z.number().nullable(),
          current_period_start: z.string().nullable(),
          current_period_end: z.string().nullable(),
          trial_ends_at: z.string().nullable(),
          scheduled_plan_id: z.string().nullable(),
          scheduled_plan_name: z.string().nullable(),
          scheduled_plan_set_at: z.string().nullable(),
        })
        .nullable(),
    })
    .nullable(),
  invoices: z.array(
    z.object({
      id: z.string(),
      period: z.string(),
      amount: z.number(),
      status: z.string(),
      order_ref: z.string().nullable(),
      mode: z.string().nullable(),
      payment_type: z.string().nullable(),
      payment_url: z.string().nullable(),
      paid_at: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
  deliveries: z.array(
    z.object({
      delivery_id: z.string(),
      invoice_id: z.string(),
      state: z.string(),
      expires_at: z.string().nullable(),
      acknowledged_at: z.string().nullable(),
      last_attempt_at: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
  learn_pilot: z
    .object({
      plan_id: z.string(),
      plan_name: z.string(),
      invoice: z.string().nullable(),
      reference: z.string().nullable(),
      requested_at: z.string().nullable(),
      paid_at: z.string().nullable(),
      expires_at: z.string(),
      reserved: z.boolean(),
    })
    .nullable(),
  audit_logs: z.array(
    z.object({
      id: z.string(),
      actor_role: z.string(),
      action: z.string(),
      target_type: z.string(),
      target_id: z.string(),
      reason: z.string(),
      outcome: z.string(),
      created_at: z.string(),
    }),
  ),
})

export const CoreE1InvoiceListSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(
    z.object({
      id: z.string(),
      company_id: z.string().nullable(),
      company_name: z.string().nullable(),
      product: z.string(),
      plan_name: z.string().nullable(),
      period: z.string().nullable(),
      amount: z.number(),
      status: z.string(),
      order_ref: z.string().nullable(),
      mode: z.string().nullable(),
      payment_type: z.string().nullable(),
      payment_url: z.string().nullable(),
      paid_at: z.string().nullable(),
      created_at: z.string().nullable(),
    }),
  ),
})

export const CoreE1OpsMonitorSchema = z.object({
  billing_settings: z.object({
    enabled: z.boolean().optional(),
    payment_mode: z.string().optional(),
  }),
  deliveries: z.array(
    z.object({
      delivery_id: z.string(),
      invoice_id: z.string(),
      company_id: z.string(),
      company_name: z.string().nullable(),
      state: z.string(),
      expires_at: z.string().nullable(),
      acknowledged_at: z.string().nullable(),
      last_attempt_at: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
  learn_pilots: z.array(
    z.object({
      company_id: z.string(),
      company_name: z.string().nullable(),
      plan_name: z.string(),
      invoice: z.string().nullable(),
      reference: z.string().nullable(),
      paid_at: z.string().nullable(),
      expires_at: z.string(),
      reserved: z.boolean(),
    }),
  ),
  authority_outbox: z.array(
    z.object({
      id: z.string(),
      event_type: z.string(),
      company_id: z.string().nullable(),
      acknowledged_at: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
})

export const CoreE1AuditLogListSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(
    z.object({
      id: z.string(),
      actor_subject: z.string(),
      actor_role: z.string(),
      action: z.string(),
      target_type: z.string(),
      target_id: z.string(),
      reason: z.string(),
      outcome: z.string(),
      metadata: z.record(z.string(), z.unknown()),
      created_at: z.string(),
    }),
  ),
})

export const CoreE1SystemPostureSchema = z.object({
  billing_settings: z.object({
    enabled: z.boolean().optional(),
    payment_mode: z.string().optional(),
  }),
  operators: z.array(
    z.object({
      core_subject: z.string(),
      role: z.string(),
      label: z.string(),
      is_active: z.boolean(),
      created_at: z.string(),
    }),
  ),
  plans: z.array(
    z.object({
      id: z.string(),
      platform: z.string(),
      tier: z.string(),
      tier_display_name: z.string(),
      price_monthly: z.number(),
      max_users: z.number().nullable(),
      is_active: z.boolean(),
      offer_version: z.string().nullable(),
      public_tier: z.string().nullable(),
    }),
  ),
})

export type CoreE1Overview = z.infer<typeof CoreE1OverviewSchema>
export type CoreE1CompanyList = z.infer<typeof CoreE1CompanyListSchema>
export type CoreE1CompanyDetail = z.infer<typeof CoreE1CompanyDetailSchema>
export type CoreE1InvoiceList = z.infer<typeof CoreE1InvoiceListSchema>
export type CoreE1OpsMonitor = z.infer<typeof CoreE1OpsMonitorSchema>
export type CoreE1AuditLogList = z.infer<typeof CoreE1AuditLogListSchema>
export type CoreE1SystemPosture = z.infer<typeof CoreE1SystemPostureSchema>
