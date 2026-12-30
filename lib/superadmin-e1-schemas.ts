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

// ── Paket A + B (Ops Suite) Schemas ─────────────────────────────────────────

export const CoreE1SubscriptionListItemSchema = z.object({
  company_id: z.string(),
  display_name: z.string(),
  owner_email: z.string().nullable(),
  product: z.string(),
  plan_name: z.string(),
  sub_status: z.string(),
  expires_at: z.string().nullable(),
  scheduled_plan_id: z.string().nullable(),
  delivery_state: z.string().nullable(),
})

export const CoreE1SubscriptionListSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(CoreE1SubscriptionListItemSchema),
})

export const CoreE1InvoiceSummarySchema = z.object({
  sandbox_paid_count: z.number().int().nonnegative(),
  sandbox_paid_amount: z.number().nonnegative(),
  prod_paid_count: z.number().int().nonnegative(),
  prod_paid_amount: z.number().nonnegative(),
  pending_count: z.number().int().nonnegative(),
  failed_count: z.number().int().nonnegative(),
})

export const CoreE1InvoiceListV2Schema = CoreE1InvoiceListSchema.extend({
  summary: CoreE1InvoiceSummarySchema,
})

export const CoreE1AuditLogListV2Schema = CoreE1AuditLogListSchema.extend({
  actions: z.array(z.string()),
  target_types: z.array(z.string()),
})

export const CoreE1AuthorityOutboxItemSchema = z.object({
  id: z.string(),
  event_type: z.string(),
  company_id: z.string().nullable(),
  acknowledged_at: z.string().nullable(),
  created_at: z.string(),
})

export const CoreE1AuthorityOutboxListSchema = z.array(CoreE1AuthorityOutboxItemSchema)

export const CoreE1GlobalLookupSchema = z.object({
  companies: z.array(
    z.object({
      company_id: z.string(),
      display_name: z.string(),
      company_status: z.string(),
      owner_email: z.string().nullable(),
    }),
  ),
  invoices: z.array(
    z.object({
      id: z.string(),
      company_id: z.string().nullable(),
      company_name: z.string().nullable(),
      product: z.string(),
      order_ref: z.string().nullable(),
      status: z.string(),
      amount: z.number(),
    }),
  ),
  deliveries: z.array(
    z.object({
      delivery_id: z.string(),
      invoice_id: z.string(),
      company_id: z.string(),
      company_name: z.string().nullable(),
      state: z.string(),
    }),
  ),
})

export const CoreE1OperatorV2Schema = z.object({
  core_subject: z.string(),
  email: z.string().nullable(),
  role: z.string(),
  label: z.string(),
  is_active: z.boolean(),
  email_confirmed: z.boolean(),
  is_banned: z.boolean(),
  is_deleted: z.boolean(),
  last_sign_in_at: z.string().nullable(),
  created_at: z.string(),
  revoked_at: z.string().nullable(),
})

export const CoreE1OperatorListV2Schema = z.array(CoreE1OperatorV2Schema)

export const CoreE1AuthUserLookupSchema = z.object({
  core_subject: z.string(),
  email: z.string(),
  email_confirmed: z.boolean(),
  is_anonymous: z.boolean(),
  is_banned: z.boolean(),
  last_sign_in_at: z.string().nullable(),
  already_operator: z.boolean(),
})

export const CoreE1OperatorMutationResultSchema = z.object({
  ok: z.boolean(),
  core_subject: z.string(),
  role: z.string().optional(),
  is_active: z.boolean(),
  label: z.string().optional(),
  noop: z.boolean().optional(),
})

export type CoreE1SubscriptionList = z.infer<typeof CoreE1SubscriptionListSchema>
export type CoreE1InvoiceListV2 = z.infer<typeof CoreE1InvoiceListV2Schema>
export type CoreE1AuditLogListV2 = z.infer<typeof CoreE1AuditLogListV2Schema>
export type CoreE1AuthorityOutboxItem = z.infer<typeof CoreE1AuthorityOutboxItemSchema>
export type CoreE1GlobalLookup = z.infer<typeof CoreE1GlobalLookupSchema>
export type CoreE1OperatorV2 = z.infer<typeof CoreE1OperatorV2Schema>
export type CoreE1AuthUserLookup = z.infer<typeof CoreE1AuthUserLookupSchema>
export const CoreE1LmsInstanceMapSchema = z.array(
  z.object({
    reservation_id: z.string(),
    company_id: z.string(),
    company_name: z.string().nullable().optional(),
    lifecycle_status: z.string(),
  }),
)

export type CoreE1OperatorMutationResult = z.infer<typeof CoreE1OperatorMutationResultSchema>
export type CoreE1LmsInstanceMapItem = z.infer<typeof CoreE1LmsInstanceMapSchema>[number]
