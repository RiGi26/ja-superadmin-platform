-- ============================================================================
-- Migration: Additive Superadmin Control Plane Read Layer for Core E1
-- Target DB: Core E1 (mcvekinhgcqygfddyifs)
-- Status: LOCAL ONLY — DO NOT APPLY TO PRODUCTION WITHOUT OWNER AUTHORIZATION
--
-- Design invariants:
--   1. 100% additive: touches ZERO existing Hub, Business/Stock, or Learn tables.
--   2. Private schema `superadmin_ops_private` has RLS + FORCE RLS and REVOKE ALL
--      from PUBLIC, anon, authenticated, service_role (and lms_sandbox if present).
--   3. All access flows strictly through SECURITY DEFINER SET search_path = ''
--      RPCs (`public.sa_e1_*`) granted ONLY to `service_role`.
--   4. Every operational read/audit RPC verifies BOTH `auth.role() = 'service_role'`
--      AND an active, confirmed, non-banned `superadmin_ops_private.operators` row.
--   5. `superadmin_ops_private.audit_logs` is strictly append-only (immutable trigger).
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

DO $preflight$
BEGIN
  IF to_regclass('public.companies') IS NULL
     OR to_regclass('public.company_memberships') IS NULL
     OR to_regclass('public.company_portal_instances') IS NULL
     OR to_regclass('wz08_v2_billing.accounts') IS NULL
     OR to_regclass('wz08_v2_billing.deliveries') IS NULL
     OR to_regclass('wz08_v2_finance.tenants') IS NULL
     OR to_regclass('wz08_v2_finance.tenant_subscriptions') IS NULL
     OR to_regclass('wz08_v2_finance.subscription_plans') IS NULL
     OR to_regclass('wz08_v2_finance.subscription_invoices') IS NULL
  THEN
    RAISE EXCEPTION 'SA_E1_BASELINE_MISSING: Core E1 required tables/views not found';
  END IF;
END
$preflight$;

-- ── 1. Private schema & tables ──────────────────────────────────────────────

CREATE SCHEMA IF NOT EXISTS superadmin_ops_private;
REVOKE ALL ON SCHEMA superadmin_ops_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS superadmin_ops_private.operators (
  core_subject uuid PRIMARY KEY,
  role         text NOT NULL CHECK (role IN ('superadmin', 'ops_readonly')),
  is_active    boolean NOT NULL DEFAULT true,
  label        text NOT NULL CHECK (length(btrim(label)) BETWEEN 2 AND 100),
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at   timestamptz,
  CHECK ((NOT is_active) = (revoked_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS sa_ops_operators_active_idx
  ON superadmin_ops_private.operators (role)
  WHERE is_active;

CREATE TABLE IF NOT EXISTS superadmin_ops_private.audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_subject uuid NOT NULL,
  actor_role    text NOT NULL CHECK (actor_role IN ('superadmin', 'ops_readonly')),
  action        text NOT NULL CHECK (length(btrim(action)) BETWEEN 2 AND 100),
  target_type   text NOT NULL CHECK (length(btrim(target_type)) BETWEEN 2 AND 60),
  target_id     text NOT NULL CHECK (length(btrim(target_id)) BETWEEN 1 AND 120),
  reason        text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  outcome       text NOT NULL CHECK (outcome IN ('ok', 'noop', 'denied', 'failed')),
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS sa_ops_audit_created_idx
  ON superadmin_ops_private.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS sa_ops_audit_target_idx
  ON superadmin_ops_private.audit_logs (target_type, target_id, created_at DESC);

ALTER TABLE superadmin_ops_private.operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE superadmin_ops_private.operators FORCE ROW LEVEL SECURITY;
ALTER TABLE superadmin_ops_private.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE superadmin_ops_private.audit_logs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON superadmin_ops_private.operators, superadmin_ops_private.audit_logs
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION superadmin_ops_private.reject_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'SA_E1_AUDIT_IMMUTABLE';
END;
$$;

REVOKE ALL ON FUNCTION superadmin_ops_private.reject_audit_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS sa_ops_audit_immutable ON superadmin_ops_private.audit_logs;
CREATE TRIGGER sa_ops_audit_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE
  ON superadmin_ops_private.audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION superadmin_ops_private.reject_audit_mutation();

-- ── 2. Internal operator verification helper ────────────────────────────────

CREATE OR REPLACE FUNCTION superadmin_ops_private.require_active_operator(p_actor uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor IS NULL THEN
    RAISE EXCEPTION 'SA_E1_DENIED';
  END IF;

  SELECT o.role
  INTO v_role
  FROM superadmin_ops_private.operators o
  JOIN auth.users u ON u.id = o.core_subject
  WHERE o.core_subject = p_actor
    AND o.is_active = true
    AND o.revoked_at IS NULL
    AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL
    AND COALESCE(u.is_anonymous, false) = false
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp());

  IF NOT FOUND OR v_role IS NULL THEN
    RAISE EXCEPTION 'SA_E1_DENIED';
  END IF;

  RETURN v_role;
END;
$$;

REVOKE ALL ON FUNCTION superadmin_ops_private.require_active_operator(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. RPC: Verify operator (used by dual-key auth check) ───────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_verify_operator(p_subject uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_subject IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'role', NULL);
  END IF;

  SELECT o.role
  INTO v_role
  FROM superadmin_ops_private.operators o
  JOIN auth.users u ON u.id = o.core_subject
  WHERE o.core_subject = p_subject
    AND o.is_active = true
    AND o.revoked_at IS NULL
    AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL
    AND COALESCE(u.is_anonymous, false) = false
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp());

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'role', NULL);
  END IF;

  RETURN jsonb_build_object('allowed', true, 'role', v_role);
END;
$$;

-- ── 4. RPC: Dashboard Overview ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_dashboard_overview(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_companies jsonb;
  v_business jsonb;
  v_learn jsonb := jsonb_build_object('paid_pilots', 0, 'pending_pilots', 0, 'active_reservations', 0);
  v_invoices jsonb;
  v_expiring jsonb;
  v_pending_invoices jsonb;
  v_pending_deliveries jsonb;
  v_recent_audit jsonb;
  v_month_start timestamptz := date_trunc('month', clock_timestamp());
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  SELECT jsonb_build_object(
    'total', count(*),
    'active', count(*) FILTER (WHERE status = 'active'),
    'inactive', count(*) FILTER (WHERE status = 'inactive'),
    'retired', count(*) FILTER (WHERE status = 'retired'),
    'new_this_month', count(*) FILTER (WHERE created_at >= v_month_start)
  )
  INTO v_companies
  FROM public.companies;

  SELECT jsonb_build_object(
    'total_accounts', count(*),
    'active_subscriptions', count(*) FILTER (
      WHERE s.status = 'active' AND (s.current_period_end IS NULL OR s.current_period_end > clock_timestamp())
    ),
    'trial_subscriptions', count(*) FILTER (
      WHERE s.status = 'trial' AND (s.trial_ends_at IS NULL OR s.trial_ends_at > clock_timestamp())
    ),
    'expiring_7d', count(*) FILTER (
      WHERE (
        (s.status = 'active' AND s.current_period_end IS NOT NULL AND s.current_period_end <= clock_timestamp() + interval '7 days')
        OR (s.status = 'trial' AND s.trial_ends_at IS NOT NULL AND s.trial_ends_at <= clock_timestamp() + interval '7 days')
      )
    ),
    'scheduled_downgrade', count(*) FILTER (WHERE s.scheduled_plan_id IS NOT NULL),
    'delivery_pending', (
      SELECT count(*) FROM wz08_v2_billing.deliveries d WHERE d.state = 'pending'
    )
  )
  INTO v_business
  FROM wz08_v2_billing.accounts a
  LEFT JOIN LATERAL (
    SELECT ts.status, ts.current_period_end, ts.trial_ends_at, ts.scheduled_plan_id
    FROM wz08_v2_finance.tenant_subscriptions ts
    WHERE ts.tenant_id = a.tenant_id
    ORDER BY ts.created_at DESC
    LIMIT 1
  ) s ON true;

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT jsonb_build_object(
        'paid_pilots', count(*) FILTER (WHERE paid_at IS NOT NULL AND expires_at > clock_timestamp()),
        'pending_pilots', count(*) FILTER (WHERE paid_at IS NULL AND invoice IS NOT NULL AND expires_at > clock_timestamp()),
        'active_reservations', CASE
          WHEN to_regclass('lms_owner_private.pilot_reservations') IS NOT NULL
          THEN (SELECT count(*) FROM lms_owner_private.pilot_reservations)
          ELSE 0
        END
      )
      FROM lms_owner_private.payment_pilot
    $q$ INTO v_learn;
  END IF;

  SELECT jsonb_build_object(
    'pending_count', count(*) FILTER (WHERE status IN ('unpaid', 'awaiting_payment')),
    'paid_30d_count', count(*) FILTER (WHERE status = 'paid' AND paid_at >= clock_timestamp() - interval '30 days'),
    'paid_30d_amount', COALESCE(sum(amount) FILTER (WHERE status = 'paid' AND paid_at >= clock_timestamp() - interval '30 days'), 0),
    'failed_30d_count', count(*) FILTER (WHERE status IN ('failed', 'expired') AND created_at >= clock_timestamp() - interval '30 days')
  )
  INTO v_invoices
  FROM wz08_v2_finance.subscription_invoices;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_expiring
  FROM (
    SELECT jsonb_build_object(
      'company_id', c.id,
      'company_name', c.display_name,
      'product', 'stock',
      'status', s.status,
      'ends_at', COALESCE(CASE WHEN s.status = 'trial' THEN s.trial_ends_at ELSE s.current_period_end END, s.current_period_end, s.trial_ends_at),
      'plan_name', p.tier_display_name
    ) AS row_obj
    FROM wz08_v2_billing.accounts a
    JOIN public.companies c ON c.id = a.company_id
    JOIN LATERAL (
      SELECT ts.status, ts.plan_id, ts.current_period_end, ts.trial_ends_at
      FROM wz08_v2_finance.tenant_subscriptions ts
      WHERE ts.tenant_id = a.tenant_id
      ORDER BY ts.created_at DESC
      LIMIT 1
    ) s ON true
    LEFT JOIN wz08_v2_finance.subscription_plans p ON p.id = s.plan_id
    WHERE (
      (s.status = 'active' AND s.current_period_end IS NOT NULL AND s.current_period_end <= clock_timestamp() + interval '7 days')
      OR (s.status = 'trial' AND s.trial_ends_at IS NOT NULL AND s.trial_ends_at <= clock_timestamp() + interval '7 days')
    )
    ORDER BY COALESCE(CASE WHEN s.status = 'trial' THEN s.trial_ends_at ELSE s.current_period_end END, clock_timestamp()) ASC
    LIMIT 6
  ) q;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_pending_invoices
  FROM (
    SELECT jsonb_build_object(
      'id', inv.id,
      'company_id', a.company_id,
      'company_name', c.display_name,
      'product', 'stock',
      'amount', inv.amount,
      'status', inv.status,
      'order_ref', inv.midtrans_order_id,
      'mode', inv.midtrans_mode,
      'payment_url', inv.redirect_url,
      'created_at', inv.created_at
    ) AS row_obj
    FROM wz08_v2_finance.subscription_invoices inv
    LEFT JOIN wz08_v2_billing.accounts a ON a.tenant_id = inv.tenant_id
    LEFT JOIN public.companies c ON c.id = a.company_id
    WHERE inv.status IN ('unpaid', 'awaiting_payment')
    ORDER BY inv.created_at DESC
    LIMIT 6
  ) q;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_pending_deliveries
  FROM (
    SELECT jsonb_build_object(
      'delivery_id', d.delivery_id,
      'invoice_id', d.invoice_id,
      'company_id', a.company_id,
      'company_name', c.display_name,
      'state', d.state,
      'expires_at', d.expires_at,
      'last_attempt_at', d.last_attempt_at,
      'created_at', d.created_at
    ) AS row_obj
    FROM wz08_v2_billing.deliveries d
    JOIN wz08_v2_billing.accounts a ON a.tenant_id = d.tenant_id
    JOIN public.companies c ON c.id = a.company_id
    WHERE d.state = 'pending'
    ORDER BY d.created_at ASC
    LIMIT 6
  ) q;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_recent_audit
  FROM (
    SELECT jsonb_build_object(
      'id', l.id,
      'actor_role', l.actor_role,
      'action', l.action,
      'target_type', l.target_type,
      'target_id', l.target_id,
      'outcome', l.outcome,
      'created_at', l.created_at
    ) AS row_obj
    FROM superadmin_ops_private.audit_logs l
    ORDER BY l.created_at DESC
    LIMIT 6
  ) q;

  RETURN jsonb_build_object(
    'companies', v_companies,
    'business', v_business,
    'learn_pilot', v_learn,
    'invoices', v_invoices,
    'expiring_soon', v_expiring,
    'pending_invoices', v_pending_invoices,
    'pending_deliveries', v_pending_deliveries,
    'recent_audit', v_recent_audit
  );
END;
$$;

-- ── 5. RPC: List Companies (paginated, Business + Learn) ────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_list_companies(
  p_actor   uuid,
  p_search  text DEFAULT '',
  p_product text DEFAULT '',
  p_status  text DEFAULT '',
  p_limit   integer DEFAULT 20,
  p_offset  integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit  integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_search text := btrim(COALESCE(p_search, ''));
  v_product text := lower(btrim(COALESCE(p_product, '')));
  v_status  text := lower(btrim(COALESCE(p_status, '')));
  v_total   bigint := 0;
  v_items   jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  WITH base AS (
    SELECT
      c.id AS company_id,
      c.display_name,
      c.status AS company_status,
      c.created_at,
      owner_m.core_auth_user_id AS owner_subject,
      owner_u.email AS owner_email,
      owner_u.last_sign_in_at AS owner_last_sign_in_at,
      COALESCE(portals.portal_types, ARRAY[]::text[]) AS portals,
      ba.tenant_id AS stock_tenant_id,
      sub.status AS stock_sub_status,
      sub.current_period_end AS stock_expires_at,
      sub.scheduled_plan_id AS stock_scheduled_plan_id,
      plan.tier_display_name AS stock_plan_name,
      plan.public_tier AS stock_public_tier,
      deliv.state AS stock_delivery_state
    FROM public.companies c
    LEFT JOIN LATERAL (
      SELECT cm.core_auth_user_id
      FROM public.company_memberships cm
      WHERE cm.company_id = c.id AND cm.role = 'owner' AND cm.status = 'active'
      ORDER BY cm.created_at ASC
      LIMIT 1
    ) owner_m ON true
    LEFT JOIN auth.users owner_u ON owner_u.id = owner_m.core_auth_user_id
    LEFT JOIN LATERAL (
      SELECT array_agg(DISTINCT pi.portal_type ORDER BY pi.portal_type) AS portal_types
      FROM public.company_portal_instances pi
      WHERE pi.company_id = c.id
    ) portals ON true
    LEFT JOIN wz08_v2_billing.accounts ba ON ba.company_id = c.id
    LEFT JOIN LATERAL (
      SELECT ts.status, ts.plan_id, ts.current_period_end, ts.scheduled_plan_id
      FROM wz08_v2_finance.tenant_subscriptions ts
      WHERE ts.tenant_id = ba.tenant_id
      ORDER BY ts.created_at DESC
      LIMIT 1
    ) sub ON true
    LEFT JOIN wz08_v2_finance.subscription_plans plan ON plan.id = sub.plan_id
    LEFT JOIN LATERAL (
      SELECT d.state
      FROM wz08_v2_billing.deliveries d
      WHERE d.tenant_id = ba.tenant_id
      ORDER BY d.created_at DESC
      LIMIT 1
    ) deliv ON true
  ),
  filtered AS (
    SELECT *
    FROM base
    WHERE (v_status = '' OR company_status = v_status)
      AND (v_product = '' OR v_product = ANY(portals))
      AND (
        v_search = ''
        OR display_name ILIKE '%' || v_search || '%'
        OR COALESCE(owner_email, '') ILIKE '%' || v_search || '%'
        OR company_id::text ILIKE '%' || v_search || '%'
      )
  )
  SELECT
    (SELECT count(*) FROM filtered),
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'company_id', f.company_id,
        'display_name', f.display_name,
        'company_status', f.company_status,
        'created_at', f.created_at,
        'owner_email', f.owner_email,
        'owner_last_sign_in_at', f.owner_last_sign_in_at,
        'portals', to_jsonb(f.portals),
        'stock_tenant_id', f.stock_tenant_id,
        'stock_sub_status', f.stock_sub_status,
        'stock_plan_name', f.stock_plan_name,
        'stock_public_tier', f.stock_public_tier,
        'stock_expires_at', f.stock_expires_at,
        'stock_scheduled_plan_id', f.stock_scheduled_plan_id,
        'stock_delivery_state', f.stock_delivery_state
      ))
      FROM (
        SELECT * FROM filtered
        ORDER BY created_at DESC, company_id DESC
        LIMIT v_limit OFFSET v_offset
      ) f
    ), '[]'::jsonb)
  INTO v_total, v_items;

  RETURN jsonb_build_object(
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'items', v_items
  );
END;
$$;

-- ── 6. RPC: Company 360 Detail ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_company_detail(
  p_actor      uuid,
  p_company_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company jsonb;
  v_owner jsonb;
  v_portals jsonb;
  v_business jsonb;
  v_invoices jsonb;
  v_deliveries jsonb;
  v_learn jsonb := NULL;
  v_audit jsonb;
  v_stock_tenant_id uuid;
  v_seats_used integer := 0;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  IF p_company_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'id', c.id,
    'display_name', c.display_name,
    'status', c.status,
    'revision', c.revision,
    'created_at', c.created_at,
    'retired_at', c.retired_at
  )
  INTO v_company
  FROM public.companies c
  WHERE c.id = p_company_id;

  IF v_company IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'membership_id', cm.id,
    'core_subject', cm.core_auth_user_id,
    'email', u.email,
    'email_confirmed_at', u.email_confirmed_at,
    'last_sign_in_at', u.last_sign_in_at,
    'created_at', u.created_at
  )
  INTO v_owner
  FROM public.company_memberships cm
  LEFT JOIN auth.users u ON u.id = cm.core_auth_user_id
  WHERE cm.company_id = p_company_id AND cm.role = 'owner' AND cm.status = 'active'
  ORDER BY cm.created_at ASC
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', pi.id,
    'portal_type', pi.portal_type,
    'lifecycle_status', pi.lifecycle_status,
    'created_at', pi.created_at
  ) ORDER BY pi.portal_type), '[]'::jsonb)
  INTO v_portals
  FROM public.company_portal_instances pi
  WHERE pi.company_id = p_company_id;

  IF to_regclass('wz08_v2_membership.memberships') IS NOT NULL THEN
    EXECUTE 'SELECT count(*)::int FROM wz08_v2_membership.memberships WHERE company_id = $1 AND revoked_at IS NULL'
      INTO v_seats_used USING p_company_id;
  END IF;

  SELECT a.tenant_id INTO v_stock_tenant_id
  FROM wz08_v2_billing.accounts a
  WHERE a.company_id = p_company_id
  LIMIT 1;

  IF v_stock_tenant_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'core_tenant_id', t.id,
      'slug', t.slug,
      'status', t.status,
      'plan_tier', t.plan_tier,
      'active_seats_used', v_seats_used,
      'subscription', CASE WHEN sub.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', sub.id,
        'status', sub.status,
        'plan_id', sub.plan_id,
        'plan_name', plan.tier_display_name,
        'price_monthly', plan.price_monthly,
        'max_users', plan.max_users,
        'current_period_start', sub.current_period_start,
        'current_period_end', sub.current_period_end,
        'trial_ends_at', sub.trial_ends_at,
        'scheduled_plan_id', sub.scheduled_plan_id,
        'scheduled_plan_name', sched.tier_display_name,
        'scheduled_plan_set_at', sub.scheduled_plan_set_at
      ) END
    )
    INTO v_business
    FROM wz08_v2_finance.tenants t
    LEFT JOIN LATERAL (
      SELECT ts.*
      FROM wz08_v2_finance.tenant_subscriptions ts
      WHERE ts.tenant_id = t.id
      ORDER BY ts.created_at DESC
      LIMIT 1
    ) sub ON true
    LEFT JOIN wz08_v2_finance.subscription_plans plan ON plan.id = sub.plan_id
    LEFT JOIN wz08_v2_finance.subscription_plans sched ON sched.id = sub.scheduled_plan_id
    WHERE t.id = v_stock_tenant_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', inv.id,
      'period', inv.period,
      'amount', inv.amount,
      'status', inv.status,
      'order_ref', inv.midtrans_order_id,
      'mode', inv.midtrans_mode,
      'payment_type', inv.payment_type,
      'payment_url', inv.redirect_url,
      'paid_at', inv.paid_at,
      'created_at', inv.created_at
    ) ORDER BY inv.created_at DESC), '[]'::jsonb)
    INTO v_invoices
    FROM (
      SELECT * FROM wz08_v2_finance.subscription_invoices
      WHERE tenant_id = v_stock_tenant_id
      ORDER BY created_at DESC
      LIMIT 20
    ) inv;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'delivery_id', d.delivery_id,
      'invoice_id', d.invoice_id,
      'state', d.state,
      'expires_at', d.expires_at,
      'acknowledged_at', d.acknowledged_at,
      'last_attempt_at', d.last_attempt_at,
      'created_at', d.created_at
    ) ORDER BY d.created_at DESC), '[]'::jsonb)
    INTO v_deliveries
    FROM (
      SELECT * FROM wz08_v2_billing.deliveries
      WHERE tenant_id = v_stock_tenant_id
      ORDER BY created_at DESC
      LIMIT 10
    ) d;
  ELSE
    v_business := NULL;
    v_invoices := '[]'::jsonb;
    v_deliveries := '[]'::jsonb;
  END IF;

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT jsonb_build_object(
        'plan_id', p.plan_id,
        'plan_name', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 'Pro' ELSE 'Basic' END,
        'invoice', p.invoice,
        'reference', p.reference,
        'requested_at', p.requested_at,
        'paid_at', p.paid_at,
        'expires_at', p.expires_at,
        'reserved', CASE
          WHEN to_regclass('lms_owner_private.pilot_reservations') IS NOT NULL
          THEN EXISTS (SELECT 1 FROM lms_owner_private.pilot_reservations r WHERE r.company_id = p.company_id)
          ELSE false
        END
      )
      FROM lms_owner_private.payment_pilot p
      WHERE p.company_id = $1
      LIMIT 1
    $q$ INTO v_learn USING p_company_id;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'actor_role', l.actor_role,
    'action', l.action,
    'target_type', l.target_type,
    'target_id', l.target_id,
    'reason', l.reason,
    'outcome', l.outcome,
    'created_at', l.created_at
  ) ORDER BY l.created_at DESC), '[]'::jsonb)
  INTO v_audit
  FROM (
    SELECT * FROM superadmin_ops_private.audit_logs
    WHERE target_id = p_company_id::text
    ORDER BY created_at DESC
    LIMIT 20
  ) l;

  RETURN jsonb_build_object(
    'company', v_company,
    'owner', v_owner,
    'portals', v_portals,
    'business', v_business,
    'invoices', v_invoices,
    'deliveries', v_deliveries,
    'learn_pilot', v_learn,
    'audit_logs', v_audit
  );
END;
$$;

-- ── 7. RPC: List Invoices (paginated, Business + Learn pilot) ───────────────

CREATE OR REPLACE FUNCTION public.sa_e1_list_invoices(
  p_actor   uuid,
  p_product text DEFAULT '',
  p_status  text DEFAULT '',
  p_limit   integer DEFAULT 50,
  p_offset  integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit   integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_offset  integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_product text := lower(btrim(COALESCE(p_product, '')));
  v_status  text := lower(btrim(COALESCE(p_status, '')));
  v_total   bigint := 0;
  v_items   jsonb := '[]'::jsonb;
  v_lms_rows jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.invoice::text,
        'company_id', p.company_id::text,
        'company_name', c.display_name,
        'product', 'lms',
        'plan_name', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 'Pro' ELSE 'Basic' END,
        'period', 'monthly',
        'amount', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 299000 ELSE 119000 END,
        'status', CASE
          WHEN p.paid_at IS NOT NULL THEN 'paid'
          WHEN p.expires_at <= clock_timestamp() THEN 'expired'
          ELSE 'awaiting_payment'
        END,
        'order_ref', COALESCE(p.reference, p.invoice::text),
        'mode', 'sandbox',
        'payment_type', 'duitku_pilot',
        'payment_url', NULL,
        'paid_at', p.paid_at,
        'created_at', COALESCE(p.requested_at, p.paid_at, p.expires_at)
      )), '[]'::jsonb)
      FROM lms_owner_private.payment_pilot p
      JOIN public.companies c ON c.id = p.company_id
      WHERE p.invoice IS NOT NULL
    $q$ INTO v_lms_rows;
  END IF;

  WITH stock_rows AS (
    SELECT
      inv.id::text AS id,
      a.company_id::text AS company_id,
      c.display_name AS company_name,
      'stock'::text AS product,
      plan.tier_display_name AS plan_name,
      inv.period::text AS period,
      inv.amount::bigint AS amount,
      inv.status::text AS status,
      inv.midtrans_order_id AS order_ref,
      inv.midtrans_mode AS mode,
      inv.payment_type AS payment_type,
      inv.redirect_url AS payment_url,
      inv.paid_at,
      inv.created_at
    FROM wz08_v2_finance.subscription_invoices inv
    LEFT JOIN wz08_v2_billing.accounts a ON a.tenant_id = inv.tenant_id
    LEFT JOIN public.companies c ON c.id = a.company_id
    LEFT JOIN wz08_v2_finance.subscription_plans plan ON plan.id = inv.plan_id
  ),
  lms_rows AS (
    SELECT
      r->>'id' AS id,
      r->>'company_id' AS company_id,
      r->>'company_name' AS company_name,
      r->>'product' AS product,
      r->>'plan_name' AS plan_name,
      r->>'period' AS period,
      (r->>'amount')::bigint AS amount,
      r->>'status' AS status,
      r->>'order_ref' AS order_ref,
      r->>'mode' AS mode,
      r->>'payment_type' AS payment_type,
      r->>'payment_url' AS payment_url,
      (r->>'paid_at')::timestamptz AS paid_at,
      (r->>'created_at')::timestamptz AS created_at
    FROM jsonb_array_elements(v_lms_rows) r
  ),
  combined AS (
    SELECT * FROM stock_rows
    UNION ALL
    SELECT * FROM lms_rows
  ),
  filtered AS (
    SELECT * FROM combined
    WHERE (v_product = '' OR product = v_product)
      AND (v_status = '' OR status = v_status)
  )
  SELECT
    (SELECT count(*) FROM filtered),
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'company_id', f.company_id,
        'company_name', f.company_name,
        'product', f.product,
        'plan_name', f.plan_name,
        'period', f.period,
        'amount', f.amount,
        'status', f.status,
        'order_ref', f.order_ref,
        'mode', f.mode,
        'payment_type', f.payment_type,
        'payment_url', f.payment_url,
        'paid_at', f.paid_at,
        'created_at', f.created_at
      ))
      FROM (
        SELECT * FROM filtered
        ORDER BY created_at DESC NULLS LAST, id DESC
        LIMIT v_limit OFFSET v_offset
      ) f
    ), '[]'::jsonb)
  INTO v_total, v_items;

  RETURN jsonb_build_object(
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'items', v_items
  );
END;
$$;

-- ── 8. RPC: Ops Monitor (Delivery Outbox + Learn Pilot + Authority Outbox) ──

CREATE OR REPLACE FUNCTION public.sa_e1_ops_monitor(
  p_actor uuid,
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_deliveries jsonb;
  v_learn_pilots jsonb := '[]'::jsonb;
  v_authority_outbox jsonb := '[]'::jsonb;
  v_billing_settings jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  SELECT jsonb_build_object(
    'enabled', s.enabled,
    'payment_mode', s.payment_mode
  )
  INTO v_billing_settings
  FROM wz08_v2_billing.settings s
  WHERE s.singleton
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_deliveries
  FROM (
    SELECT jsonb_build_object(
      'delivery_id', d.delivery_id,
      'invoice_id', d.invoice_id,
      'company_id', a.company_id,
      'company_name', c.display_name,
      'state', d.state,
      'expires_at', d.expires_at,
      'acknowledged_at', d.acknowledged_at,
      'last_attempt_at', d.last_attempt_at,
      'created_at', d.created_at
    ) AS row_obj
    FROM wz08_v2_billing.deliveries d
    JOIN wz08_v2_billing.accounts a ON a.tenant_id = d.tenant_id
    JOIN public.companies c ON c.id = a.company_id
    ORDER BY (d.state = 'pending') DESC, d.created_at DESC
    LIMIT v_limit
  ) q;

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
      FROM (
        SELECT jsonb_build_object(
          'company_id', p.company_id,
          'company_name', c.display_name,
          'plan_name', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 'Pro' ELSE 'Basic' END,
          'invoice', p.invoice,
          'reference', p.reference,
          'paid_at', p.paid_at,
          'expires_at', p.expires_at,
          'reserved', CASE
            WHEN to_regclass('lms_owner_private.pilot_reservations') IS NOT NULL
            THEN EXISTS (SELECT 1 FROM lms_owner_private.pilot_reservations r WHERE r.company_id = p.company_id)
            ELSE false
          END
        ) AS row_obj
        FROM lms_owner_private.payment_pilot p
        JOIN public.companies c ON c.id = p.company_id
        ORDER BY p.expires_at DESC
        LIMIT $1
      ) q
    $q$ INTO v_learn_pilots USING v_limit;
  END IF;

  IF to_regclass('stock_membership_private.authority_outbox') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
      FROM (
        SELECT jsonb_build_object(
          'id', o.id,
          'event_type', o.event_type,
          'company_id', o.company_id,
          'acknowledged_at', o.acknowledged_at,
          'created_at', o.created_at
        ) AS row_obj
        FROM stock_membership_private.authority_outbox o
        ORDER BY (o.acknowledged_at IS NULL) DESC, o.created_at DESC
        LIMIT $1
      ) q
    $q$ INTO v_authority_outbox USING v_limit;
  END IF;

  RETURN jsonb_build_object(
    'billing_settings', COALESCE(v_billing_settings, '{}'::jsonb),
    'deliveries', v_deliveries,
    'learn_pilots', v_learn_pilots,
    'authority_outbox', v_authority_outbox
  );
END;
$$;

-- ── 9. RPC: List Audit Logs (paginated) ─────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_list_audit_logs(
  p_actor  uuid,
  p_limit  integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit  integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_total  bigint := 0;
  v_items  jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  SELECT count(*) INTO v_total FROM superadmin_ops_private.audit_logs;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'actor_subject', l.actor_subject,
    'actor_role', l.actor_role,
    'action', l.action,
    'target_type', l.target_type,
    'target_id', l.target_id,
    'reason', l.reason,
    'outcome', l.outcome,
    'metadata', l.metadata,
    'created_at', l.created_at
  )), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT * FROM superadmin_ops_private.audit_logs
    ORDER BY created_at DESC, id DESC
    LIMIT v_limit OFFSET v_offset
  ) l;

  RETURN jsonb_build_object(
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'items', v_items
  );
END;
$$;

-- ── 10. RPC: Read-only Plan Catalog & Operator Posture ──────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_system_posture(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plans jsonb;
  v_operators jsonb;
  v_billing_settings jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'platform', p.platform,
    'tier', p.tier,
    'tier_display_name', p.tier_display_name,
    'price_monthly', p.price_monthly,
    'max_users', p.max_users,
    'is_active', p.is_active,
    'offer_version', p.offer_version,
    'public_tier', p.public_tier
  ) ORDER BY p.platform DESC, p.price_monthly ASC), '[]'::jsonb)
  INTO v_plans
  FROM wz08_v2_finance.subscription_plans p
  WHERE p.platform IN ('stock', 'lms');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'core_subject', o.core_subject,
    'role', o.role,
    'label', o.label,
    'is_active', o.is_active,
    'created_at', o.created_at
  ) ORDER BY o.created_at ASC), '[]'::jsonb)
  INTO v_operators
  FROM superadmin_ops_private.operators o
  JOIN auth.users u ON u.id = o.core_subject
  WHERE o.is_active = true
    AND o.revoked_at IS NULL
    AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL
    AND COALESCE(u.is_anonymous, false) = false
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp());

  SELECT jsonb_build_object(
    'enabled', s.enabled,
    'payment_mode', s.payment_mode
  )
  INTO v_billing_settings
  FROM wz08_v2_billing.settings s
  WHERE s.singleton
  LIMIT 1;

  RETURN jsonb_build_object(
    'billing_settings', COALESCE(v_billing_settings, '{}'::jsonb),
    'operators', v_operators,
    'plans', v_plans
  );
END;
$$;

-- ── 11. RPC: Append-only Audit Writer (for controlled ops actions) ──────────

CREATE OR REPLACE FUNCTION public.sa_e1_record_audit(
  p_actor       uuid,
  p_action      text,
  p_target_type text,
  p_target_id   text,
  p_reason      text,
  p_outcome     text,
  p_metadata    jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_id   uuid;
BEGIN
  v_role := superadmin_ops_private.require_active_operator(p_actor);

  INSERT INTO superadmin_ops_private.audit_logs (
    actor_subject, actor_role, action, target_type, target_id, reason, outcome, metadata
  )
  VALUES (
    p_actor, v_role, p_action, p_target_type, p_target_id, p_reason, p_outcome, COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- ── 12. Strict Grants (service_role ONLY) ───────────────────────────────────

DO $grants$
DECLARE
  fn text;
  fns text[] := ARRAY[
    'public.sa_e1_verify_operator(uuid)',
    'public.sa_e1_dashboard_overview(uuid)',
    'public.sa_e1_list_companies(uuid,text,text,text,integer,integer)',
    'public.sa_e1_company_detail(uuid,uuid)',
    'public.sa_e1_list_invoices(uuid,text,text,integer,integer)',
    'public.sa_e1_ops_monitor(uuid,integer)',
    'public.sa_e1_list_audit_logs(uuid,integer,integer)',
    'public.sa_e1_system_posture(uuid)',
    'public.sa_e1_record_audit(uuid,text,text,text,text,text,jsonb)'
  ];
BEGIN
  FOREACH fn IN ARRAY fns LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_sandbox') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM lms_sandbox', fn);
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_sandbox') THEN
    REVOKE ALL ON SCHEMA superadmin_ops_private FROM lms_sandbox;
    REVOKE ALL ON superadmin_ops_private.operators, superadmin_ops_private.audit_logs FROM lms_sandbox;
    REVOKE ALL ON FUNCTION superadmin_ops_private.reject_audit_mutation() FROM lms_sandbox;
    REVOKE ALL ON FUNCTION superadmin_ops_private.require_active_operator(uuid) FROM lms_sandbox;
  END IF;
END
$grants$;

COMMIT;
