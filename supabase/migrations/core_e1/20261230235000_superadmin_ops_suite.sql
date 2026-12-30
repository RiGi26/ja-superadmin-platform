-- ============================================================================
-- Migration: Superadmin Ops Suite (Paket A + B) — Additive Core E1 RPCs
-- Target DB: Core E1 (mcvekinhgcqygfddyifs)
-- Status: LOCAL ONLY — DO NOT APPLY TO PRODUCTION WITHOUT OWNER AUTHORIZATION
--
-- Design invariants:
--   1. 100% additive on top of 20261230160000_superadmin_ops_read_plane.sql.
--   2. Preserves ALL existing RPC signatures (zero downtime for live deploy).
--   3. Touches ZERO Hub, Business/Stock, or Learn tables/policies/triggers.
--   4. Every RPC uses SECURITY DEFINER SET search_path = '' and checks BOTH
--      `auth.role() = 'service_role'` AND an active confirmed operator row.
--   5. Operator mutation RPCs additionally require `role = 'superadmin'`,
--      lock `operators` against race conditions, prevent removing/demoting the
--      last active superadmin, and write append-only `audit_logs` atomically.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

DO $preflight$
BEGIN
  IF to_regclass('superadmin_ops_private.operators') IS NULL
     OR to_regclass('superadmin_ops_private.audit_logs') IS NULL
     OR to_regprocedure('superadmin_ops_private.require_active_operator(uuid)') IS NULL
     OR to_regclass('public.companies') IS NULL
     OR to_regclass('wz08_v2_billing.accounts') IS NULL
     OR to_regclass('wz08_v2_billing.deliveries') IS NULL
     OR to_regclass('wz08_v2_finance.tenant_subscriptions') IS NULL
     OR to_regclass('wz08_v2_finance.subscription_plans') IS NULL
     OR to_regclass('wz08_v2_finance.subscription_invoices') IS NULL
  THEN
    RAISE EXCEPTION 'SA_E1_OPS_SUITE_BASELINE_MISSING: apply 20261230160000_superadmin_ops_read_plane first';
  END IF;
END
$preflight$;

-- ── 1. Internal helper: require superadmin write role ───────────────────────

CREATE OR REPLACE FUNCTION superadmin_ops_private.require_superadmin_writer(p_actor uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := superadmin_ops_private.require_active_operator(p_actor);
  IF v_role IS DISTINCT FROM 'superadmin' THEN
    RAISE EXCEPTION 'SA_E1_FORBIDDEN';
  END IF;
  RETURN v_role;
END;
$$;

REVOKE ALL ON FUNCTION superadmin_ops_private.require_superadmin_writer(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. RPC: Subscriptions across Business + Learn Pilot (paginated) ─────────

CREATE OR REPLACE FUNCTION public.sa_e1_list_subscriptions(
  p_actor   uuid,
  p_product text DEFAULT '',
  p_status  text DEFAULT '',
  p_limit   integer DEFAULT 25,
  p_offset  integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit    integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset   integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_product  text := lower(btrim(COALESCE(p_product, '')));
  v_status   text := lower(btrim(COALESCE(p_status, '')));
  v_lms_rows jsonb := '[]'::jsonb;
  v_total    bigint := 0;
  v_items    jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'company_id', p.company_id::text,
        'display_name', c.display_name,
        'owner_email', owner_u.email,
        'product', 'lms',
        'plan_name', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 'Learn Pro' ELSE 'Learn Basic' END,
        'sub_status', CASE
          WHEN p.paid_at IS NOT NULL AND p.expires_at > clock_timestamp() THEN 'active'
          WHEN p.paid_at IS NOT NULL AND p.expires_at <= clock_timestamp() THEN 'expired'
          WHEN p.invoice IS NOT NULL AND p.expires_at > clock_timestamp() THEN 'trial'
          ELSE 'expired'
        END,
        'expires_at', p.expires_at,
        'scheduled_plan_id', NULL,
        'delivery_state', CASE
          WHEN to_regclass('lms_owner_private.pilot_reservations') IS NOT NULL
               AND EXISTS (SELECT 1 FROM lms_owner_private.pilot_reservations r WHERE r.company_id = p.company_id)
          THEN 'active'
          WHEN p.paid_at IS NOT NULL THEN 'pending'
          ELSE NULL
        END,
        'sort_at', COALESCE(p.paid_at, p.requested_at, p.expires_at)
      )), '[]'::jsonb)
      FROM lms_owner_private.payment_pilot p
      JOIN public.companies c ON c.id = p.company_id
      LEFT JOIN LATERAL (
        SELECT cm.core_auth_user_id
        FROM public.company_memberships cm
        WHERE cm.company_id = c.id AND cm.role = 'owner' AND cm.status = 'active'
        ORDER BY cm.created_at ASC
        LIMIT 1
      ) owner_m ON true
      LEFT JOIN auth.users owner_u ON owner_u.id = owner_m.core_auth_user_id
    $q$ INTO v_lms_rows;
  END IF;

  WITH stock_rows AS (
    SELECT
      c.id::text AS company_id,
      c.display_name,
      owner_u.email AS owner_email,
      'stock'::text AS product,
      COALESCE(plan.tier_display_name, t.plan_tier, 'Business') AS plan_name,
      sub.status::text AS sub_status,
      sub.current_period_end AS expires_at,
      sub.scheduled_plan_id::text AS scheduled_plan_id,
      deliv.state::text AS delivery_state,
      COALESCE(sub.updated_at, sub.created_at, c.created_at) AS sort_at
    FROM wz08_v2_billing.accounts ba
    JOIN public.companies c ON c.id = ba.company_id
    LEFT JOIN wz08_v2_finance.tenants t ON t.id = ba.tenant_id
    LEFT JOIN LATERAL (
      SELECT cm.core_auth_user_id
      FROM public.company_memberships cm
      WHERE cm.company_id = c.id AND cm.role = 'owner' AND cm.status = 'active'
      ORDER BY cm.created_at ASC
      LIMIT 1
    ) owner_m ON true
    LEFT JOIN auth.users owner_u ON owner_u.id = owner_m.core_auth_user_id
    LEFT JOIN LATERAL (
      SELECT ts.status, ts.plan_id, ts.current_period_end, ts.scheduled_plan_id, ts.created_at, ts.updated_at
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
    WHERE sub.status IS NOT NULL
  ),
  lms_rows AS (
    SELECT
      r->>'company_id' AS company_id,
      r->>'display_name' AS display_name,
      r->>'owner_email' AS owner_email,
      r->>'product' AS product,
      r->>'plan_name' AS plan_name,
      r->>'sub_status' AS sub_status,
      (r->>'expires_at')::timestamptz AS expires_at,
      r->>'scheduled_plan_id' AS scheduled_plan_id,
      r->>'delivery_state' AS delivery_state,
      (r->>'sort_at')::timestamptz AS sort_at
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
      AND (v_status = '' OR sub_status = v_status)
  )
  SELECT
    (SELECT count(*) FROM filtered),
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'company_id', f.company_id,
        'display_name', f.display_name,
        'owner_email', f.owner_email,
        'product', f.product,
        'plan_name', f.plan_name,
        'sub_status', f.sub_status,
        'expires_at', f.expires_at,
        'scheduled_plan_id', f.scheduled_plan_id,
        'delivery_state', f.delivery_state
      ))
      FROM (
        SELECT * FROM filtered
        ORDER BY sort_at DESC NULLS LAST, company_id DESC, product ASC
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

-- ── 3. RPC: Invoices v2 (paginated + mode/search + sandbox vs prod KPIs) ────

CREATE OR REPLACE FUNCTION public.sa_e1_list_invoices_v2(
  p_actor   uuid,
  p_product text DEFAULT '',
  p_status  text DEFAULT '',
  p_mode    text DEFAULT '',
  p_search  text DEFAULT '',
  p_limit   integer DEFAULT 25,
  p_offset  integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit    integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset   integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_product  text := lower(btrim(COALESCE(p_product, '')));
  v_status   text := lower(btrim(COALESCE(p_status, '')));
  v_mode     text := lower(btrim(COALESCE(p_mode, '')));
  v_search   text := lower(btrim(COALESCE(p_search, '')));
  v_lms_rows jsonb := '[]'::jsonb;
  v_total    bigint := 0;
  v_items    jsonb := '[]'::jsonb;
  v_summary  jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.invoice::text,
        'company_id', p.company_id::text,
        'company_name', c.display_name,
        'product', 'lms',
        'plan_name', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 'Learn Pro' ELSE 'Learn Basic' END,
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
      COALESCE(NULLIF(lower(btrim(inv.midtrans_mode)), ''), 'unknown') AS mode,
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
      COALESCE(NULLIF(lower(btrim(r->>'mode')), ''), 'sandbox') AS mode,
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
  scoped_summary AS (
    SELECT * FROM combined
    WHERE (v_product = '' OR product = v_product)
  ),
  filtered AS (
    SELECT * FROM scoped_summary
    WHERE (v_status = '' OR status = v_status)
      AND (v_mode = '' OR mode = v_mode)
      AND (
        v_search = ''
        OR strpos(lower(COALESCE(company_name, '')), v_search) > 0
        OR strpos(lower(COALESCE(order_ref, '')), v_search) > 0
        OR strpos(lower(id), v_search) > 0
      )
  )
  SELECT
    (SELECT count(*) FROM filtered),
    COALESCE((
      SELECT jsonb_build_object(
        'sandbox_paid_count', count(*) FILTER (WHERE status = 'paid' AND mode = 'sandbox'),
        'sandbox_paid_amount', COALESCE(sum(amount) FILTER (WHERE status = 'paid' AND mode = 'sandbox'), 0),
        'prod_paid_count', count(*) FILTER (WHERE status = 'paid' AND mode = 'production'),
        'prod_paid_amount', COALESCE(sum(amount) FILTER (WHERE status = 'paid' AND mode = 'production'), 0),
        'pending_count', count(*) FILTER (WHERE status IN ('unpaid', 'awaiting_payment')),
        'failed_count', count(*) FILTER (WHERE status IN ('failed', 'expired'))
      )
      FROM scoped_summary
    ), jsonb_build_object(
      'sandbox_paid_count', 0,
      'sandbox_paid_amount', 0,
      'prod_paid_count', 0,
      'prod_paid_amount', 0,
      'pending_count', 0,
      'failed_count', 0
    )),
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
  INTO v_total, v_summary, v_items;

  RETURN jsonb_build_object(
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'summary', v_summary,
    'items', v_items
  );
END;
$$;

-- ── 4. RPC: Audit Logs v2 (filters + search + pagination + distinct chips) ──

CREATE OR REPLACE FUNCTION public.sa_e1_list_audit_logs_v2(
  p_actor       uuid,
  p_action      text DEFAULT '',
  p_outcome     text DEFAULT '',
  p_target_type text DEFAULT '',
  p_search      text DEFAULT '',
  p_limit       integer DEFAULT 25,
  p_offset      integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit   integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 1000);
  v_offset  integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_action  text := btrim(COALESCE(p_action, ''));
  v_outcome text := lower(btrim(COALESCE(p_outcome, '')));
  v_target  text := lower(btrim(COALESCE(p_target_type, '')));
  v_search  text := lower(btrim(COALESCE(p_search, '')));
  v_total   bigint := 0;
  v_items   jsonb := '[]'::jsonb;
  v_actions jsonb := '[]'::jsonb;
  v_targets jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  WITH filtered AS (
    SELECT l.*
    FROM superadmin_ops_private.audit_logs l
    WHERE (v_action = '' OR l.action = v_action)
      AND (v_outcome = '' OR l.outcome = v_outcome)
      AND (v_target = '' OR lower(l.target_type) = v_target)
      AND (
        v_search = ''
        OR strpos(lower(l.action), v_search) > 0
        OR strpos(lower(l.target_id), v_search) > 0
        OR strpos(lower(l.reason), v_search) > 0
        OR strpos(lower(l.actor_subject::text), v_search) > 0
      )
  )
  SELECT
    (SELECT count(*) FROM filtered),
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'actor_subject', f.actor_subject,
        'actor_role', f.actor_role,
        'action', f.action,
        'target_type', f.target_type,
        'target_id', f.target_id,
        'reason', f.reason,
        'outcome', f.outcome,
        'metadata', f.metadata,
        'created_at', f.created_at
      ))
      FROM (
        SELECT * FROM filtered
        ORDER BY created_at DESC, id DESC
        LIMIT v_limit OFFSET v_offset
      ) f
    ), '[]'::jsonb)
  INTO v_total, v_items;

  SELECT COALESCE(jsonb_agg(a.action ORDER BY a.action), '[]'::jsonb)
  INTO v_actions
  FROM (SELECT DISTINCT action FROM superadmin_ops_private.audit_logs LIMIT 50) a;

  SELECT COALESCE(jsonb_agg(t.target_type ORDER BY t.target_type), '[]'::jsonb)
  INTO v_targets
  FROM (SELECT DISTINCT target_type FROM superadmin_ops_private.audit_logs LIMIT 30) t;

  RETURN jsonb_build_object(
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'actions', v_actions,
    'target_types', v_targets,
    'items', v_items
  );
END;
$$;

-- ── 5. RPC: Authority Outbox for a single Company ───────────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_company_authority_outbox(
  p_actor      uuid,
  p_company_id uuid,
  p_limit      integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_rows  jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  IF p_company_id IS NULL OR to_regclass('stock_membership_private.authority_outbox') IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  EXECUTE $q$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', o.id,
      'event_type', o.event_type,
      'company_id', o.company_id,
      'acknowledged_at', o.acknowledged_at,
      'created_at', o.created_at
    )), '[]'::jsonb)
    FROM (
      SELECT id, event_type, company_id, acknowledged_at, created_at
      FROM stock_membership_private.authority_outbox
      WHERE company_id = $1
      ORDER BY (acknowledged_at IS NULL) DESC, created_at DESC
      LIMIT $2
    ) o
  $q$ INTO v_rows USING p_company_id, v_limit;

  RETURN COALESCE(v_rows, '[]'::jsonb);
END;
$$;

-- ── 6. RPC: Global Support Lookup (Cmd+K) ───────────────────────────────────

CREATE OR REPLACE FUNCTION public.sa_e1_global_lookup(
  p_actor uuid,
  p_query text,
  p_limit integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_q          text := lower(btrim(COALESCE(p_query, '')));
  v_limit      integer := LEAST(GREATEST(COALESCE(p_limit, 12), 1), 20);
  v_companies  jsonb := '[]'::jsonb;
  v_invoices   jsonb := '[]'::jsonb;
  v_deliveries jsonb := '[]'::jsonb;
  v_lms_invs   jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  IF length(v_q) < 2 THEN
    RETURN jsonb_build_object(
      'companies', '[]'::jsonb,
      'invoices', '[]'::jsonb,
      'deliveries', '[]'::jsonb
    );
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'company_id', x.company_id,
    'display_name', x.display_name,
    'company_status', x.company_status,
    'owner_email', x.owner_email
  )), '[]'::jsonb)
  INTO v_companies
  FROM (
    SELECT
      c.id AS company_id,
      c.display_name,
      c.status AS company_status,
      u.email AS owner_email
    FROM public.companies c
    LEFT JOIN LATERAL (
      SELECT cm.core_auth_user_id
      FROM public.company_memberships cm
      WHERE cm.company_id = c.id AND cm.role = 'owner' AND cm.status = 'active'
      ORDER BY cm.created_at ASC
      LIMIT 1
    ) m ON true
    LEFT JOIN auth.users u ON u.id = m.core_auth_user_id
    WHERE strpos(lower(c.display_name), v_q) > 0
       OR strpos(lower(c.id::text), v_q) > 0
       OR strpos(lower(COALESCE(u.email, '')), v_q) > 0
    ORDER BY c.created_at DESC
    LIMIT v_limit
  ) x;

  IF to_regclass('lms_owner_private.payment_pilot') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.invoice::text,
        'company_id', p.company_id::text,
        'company_name', c.display_name,
        'product', 'lms',
        'order_ref', COALESCE(p.reference, p.invoice::text),
        'status', CASE
          WHEN p.paid_at IS NOT NULL THEN 'paid'
          WHEN p.expires_at <= clock_timestamp() THEN 'expired'
          ELSE 'awaiting_payment'
        END,
        'amount', CASE WHEN p.plan_id = '5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102' THEN 299000 ELSE 119000 END
      )), '[]'::jsonb)
      FROM lms_owner_private.payment_pilot p
      JOIN public.companies c ON c.id = p.company_id
      WHERE p.invoice IS NOT NULL
        AND (
          strpos(lower(p.invoice::text), $1) > 0
          OR strpos(lower(COALESCE(p.reference, '')), $1) > 0
          OR strpos(lower(c.display_name), $1) > 0
        )
    $q$ INTO v_lms_invs USING v_q;
  END IF;

  WITH stock_invs AS (
    SELECT
      inv.id::text AS id,
      a.company_id::text AS company_id,
      c.display_name AS company_name,
      'stock'::text AS product,
      inv.midtrans_order_id AS order_ref,
      inv.status::text AS status,
      inv.amount::bigint AS amount
    FROM wz08_v2_finance.subscription_invoices inv
    LEFT JOIN wz08_v2_billing.accounts a ON a.tenant_id = inv.tenant_id
    LEFT JOIN public.companies c ON c.id = a.company_id
    WHERE strpos(lower(inv.id::text), v_q) > 0
       OR strpos(lower(COALESCE(inv.midtrans_order_id, '')), v_q) > 0
       OR strpos(lower(COALESCE(c.display_name, '')), v_q) > 0
    ORDER BY inv.created_at DESC
    LIMIT v_limit
  ),
  lms_invs AS (
    SELECT
      r->>'id' AS id,
      r->>'company_id' AS company_id,
      r->>'company_name' AS company_name,
      r->>'product' AS product,
      r->>'order_ref' AS order_ref,
      r->>'status' AS status,
      (r->>'amount')::bigint AS amount
    FROM jsonb_array_elements(v_lms_invs) r
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u.id,
    'company_id', u.company_id,
    'company_name', u.company_name,
    'product', u.product,
    'order_ref', u.order_ref,
    'status', u.status,
    'amount', u.amount
  )), '[]'::jsonb)
  INTO v_invoices
  FROM (
    SELECT * FROM stock_invs
    UNION ALL
    SELECT * FROM lms_invs
    LIMIT v_limit
  ) u;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'delivery_id', x.delivery_id,
    'invoice_id', x.invoice_id,
    'company_id', x.company_id,
    'company_name', x.company_name,
    'state', x.state
  )), '[]'::jsonb)
  INTO v_deliveries
  FROM (
    SELECT
      d.delivery_id,
      d.invoice_id,
      a.company_id,
      c.display_name AS company_name,
      d.state
    FROM wz08_v2_billing.deliveries d
    JOIN wz08_v2_billing.accounts a ON a.tenant_id = d.tenant_id
    JOIN public.companies c ON c.id = a.company_id
    WHERE strpos(lower(d.delivery_id::text), v_q) > 0
       OR strpos(lower(d.invoice_id::text), v_q) > 0
       OR strpos(lower(c.display_name), v_q) > 0
    ORDER BY (d.state = 'pending') DESC, d.created_at DESC
    LIMIT v_limit
  ) x;

  RETURN jsonb_build_object(
    'companies', v_companies,
    'invoices', v_invoices,
    'deliveries', v_deliveries
  );
END;
$$;

-- ── 7. RPCs: Operator Management (Superadmin writer + anti-lockout) ─────────

CREATE OR REPLACE FUNCTION public.sa_e1_list_operators_v2(p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_items jsonb := '[]'::jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_active_operator(p_actor);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'core_subject', o.core_subject,
    'email', u.email,
    'role', o.role,
    'label', o.label,
    'is_active', o.is_active,
    'email_confirmed', (u.email_confirmed_at IS NOT NULL),
    'is_banned', (u.banned_until IS NOT NULL AND u.banned_until > clock_timestamp()),
    'is_deleted', (u.deleted_at IS NOT NULL),
    'last_sign_in_at', u.last_sign_in_at,
    'created_at', o.created_at,
    'revoked_at', o.revoked_at
  ) ORDER BY o.is_active DESC, o.created_at ASC), '[]'::jsonb)
  INTO v_items
  FROM superadmin_ops_private.operators o
  LEFT JOIN auth.users u ON u.id = o.core_subject;

  RETURN v_items;
END;
$$;

CREATE OR REPLACE FUNCTION public.sa_e1_find_auth_user_by_email(
  p_actor uuid,
  p_email text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(COALESCE(p_email, '')));
  v_row   jsonb;
BEGIN
  PERFORM superadmin_ops_private.require_superadmin_writer(p_actor);

  IF v_email = '' OR strpos(v_email, '@') = 0 THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'core_subject', u.id,
    'email', u.email,
    'email_confirmed', (u.email_confirmed_at IS NOT NULL),
    'is_anonymous', COALESCE(u.is_anonymous, false),
    'is_banned', (u.banned_until IS NOT NULL AND u.banned_until > clock_timestamp()),
    'last_sign_in_at', u.last_sign_in_at,
    'already_operator', EXISTS (
      SELECT 1 FROM superadmin_ops_private.operators o WHERE o.core_subject = u.id
    )
  )
  INTO v_row
  FROM auth.users u
  WHERE lower(btrim(COALESCE(u.email, ''))) = v_email
    AND u.deleted_at IS NULL
  LIMIT 1;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.sa_e1_upsert_operator(
  p_actor          uuid,
  p_target_subject uuid,
  p_role           text,
  p_label          text,
  p_reason         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_role    text;
  v_label         text := btrim(COALESCE(p_label, ''));
  v_reason        text := btrim(COALESCE(p_reason, ''));
  v_existing      superadmin_ops_private.operators%ROWTYPE;
  v_active_admins integer := 0;
  v_target_email  text;
  v_is_insert     boolean := false;
BEGIN
  v_actor_role := superadmin_ops_private.require_superadmin_writer(p_actor);

  IF p_target_subject IS NULL THEN
    RAISE EXCEPTION 'SA_E1_INVALID_INPUT: target_subject wajib';
  END IF;
  IF p_role NOT IN ('superadmin', 'ops_readonly') THEN
    RAISE EXCEPTION 'SA_E1_INVALID_INPUT: role tidak valid';
  END IF;
  IF length(v_label) < 2 OR length(v_label) > 100 THEN
    RAISE EXCEPTION 'SA_E1_INVALID_INPUT: label harus 2-100 karakter';
  END IF;
  IF length(v_reason) < 10 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'SA_E1_INVALID_INPUT: alasan harus 10-500 karakter';
  END IF;

  SELECT u.email INTO v_target_email
  FROM auth.users u
  WHERE u.id = p_target_subject
    AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL
    AND COALESCE(u.is_anonymous, false) = false
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp());

  IF NOT FOUND OR v_target_email IS NULL THEN
    RAISE EXCEPTION 'SA_E1_TARGET_USER_INVALID';
  END IF;

  LOCK TABLE superadmin_ops_private.operators IN EXCLUSIVE MODE;

  SELECT * INTO v_existing
  FROM superadmin_ops_private.operators
  WHERE core_subject = p_target_subject;

  IF NOT FOUND THEN
    v_is_insert := true;
    INSERT INTO superadmin_ops_private.operators (core_subject, role, is_active, label, revoked_at)
    VALUES (p_target_subject, p_role, true, v_label, NULL);
  ELSE
    IF v_existing.is_active AND v_existing.role = 'superadmin' AND p_role <> 'superadmin' THEN
      SELECT count(*) INTO v_active_admins
      FROM superadmin_ops_private.operators o
      JOIN auth.users u ON u.id = o.core_subject
      WHERE o.is_active = true
        AND o.revoked_at IS NULL
        AND o.role = 'superadmin'
        AND u.deleted_at IS NULL
        AND u.email_confirmed_at IS NOT NULL
        AND COALESCE(u.is_anonymous, false) = false
        AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp());
      IF v_active_admins <= 1 THEN
        RAISE EXCEPTION 'SA_E1_LAST_SUPERADMIN';
      END IF;
    END IF;

    UPDATE superadmin_ops_private.operators
    SET role = p_role, label = v_label, is_active = true, revoked_at = NULL
    WHERE core_subject = p_target_subject;
  END IF;

  INSERT INTO superadmin_ops_private.audit_logs (
    actor_subject, actor_role, action, target_type, target_id, reason, outcome, metadata
  )
  VALUES (
    p_actor,
    v_actor_role,
    CASE WHEN v_is_insert THEN 'operator_grant' ELSE 'operator_update' END,
    'operator',
    p_target_subject::text,
    v_reason,
    'ok',
    jsonb_build_object('role', p_role, 'previous_role', v_existing.role, 'reactivated', COALESCE(NOT v_existing.is_active, false))
  );

  RETURN jsonb_build_object(
    'ok', true,
    'core_subject', p_target_subject,
    'role', p_role,
    'is_active', true,
    'label', v_label
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sa_e1_set_operator_active(
  p_actor          uuid,
  p_target_subject uuid,
  p_is_active      boolean,
  p_reason         text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_role    text;
  v_reason        text := btrim(COALESCE(p_reason, ''));
  v_existing      superadmin_ops_private.operators%ROWTYPE;
  v_active_admins integer := 0;
BEGIN
  v_actor_role := superadmin_ops_private.require_superadmin_writer(p_actor);

  IF p_target_subject IS NULL OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'SA_E1_INVALID_INPUT: parameter wajib tidak lengkap';
  END IF;
  IF length(v_reason) < 10 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'SA_E1_INVALID_INPUT: alasan harus 10-500 karakter';
  END IF;

  LOCK TABLE superadmin_ops_private.operators IN EXCLUSIVE MODE;

  SELECT * INTO v_existing
  FROM superadmin_ops_private.operators
  WHERE core_subject = p_target_subject;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SA_E1_OPERATOR_NOT_FOUND';
  END IF;

  IF v_existing.is_active = p_is_active THEN
    INSERT INTO superadmin_ops_private.audit_logs (
      actor_subject, actor_role, action, target_type, target_id, reason, outcome, metadata
    )
    VALUES (
      p_actor, v_actor_role,
      CASE WHEN p_is_active THEN 'operator_reactivate' ELSE 'operator_revoke' END,
      'operator', p_target_subject::text, v_reason, 'noop',
      jsonb_build_object('role', v_existing.role, 'is_active', p_is_active)
    );
    RETURN jsonb_build_object('ok', true, 'core_subject', p_target_subject, 'is_active', p_is_active, 'noop', true);
  END IF;

  IF NOT p_is_active AND v_existing.role = 'superadmin' THEN
    SELECT count(*) INTO v_active_admins
    FROM superadmin_ops_private.operators o
    JOIN auth.users u ON u.id = o.core_subject
    WHERE o.is_active = true
      AND o.revoked_at IS NULL
      AND o.role = 'superadmin'
      AND u.deleted_at IS NULL
      AND u.email_confirmed_at IS NOT NULL
      AND COALESCE(u.is_anonymous, false) = false
      AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp());
    IF v_active_admins <= 1 THEN
      RAISE EXCEPTION 'SA_E1_LAST_SUPERADMIN';
    END IF;
  END IF;

  IF p_is_active THEN
    IF NOT EXISTS (
      SELECT 1 FROM auth.users u
      WHERE u.id = p_target_subject
        AND u.deleted_at IS NULL
        AND u.email_confirmed_at IS NOT NULL
        AND COALESCE(u.is_anonymous, false) = false
        AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp())
    ) THEN
      RAISE EXCEPTION 'SA_E1_TARGET_USER_INVALID';
    END IF;
  END IF;

  UPDATE superadmin_ops_private.operators
  SET
    is_active = p_is_active,
    revoked_at = CASE WHEN p_is_active THEN NULL ELSE clock_timestamp() END
  WHERE core_subject = p_target_subject;

  INSERT INTO superadmin_ops_private.audit_logs (
    actor_subject, actor_role, action, target_type, target_id, reason, outcome, metadata
  )
  VALUES (
    p_actor,
    v_actor_role,
    CASE WHEN p_is_active THEN 'operator_reactivate' ELSE 'operator_revoke' END,
    'operator',
    p_target_subject::text,
    v_reason,
    'ok',
    jsonb_build_object('role', v_existing.role, 'is_active', p_is_active)
  );

  RETURN jsonb_build_object('ok', true, 'core_subject', p_target_subject, 'is_active', p_is_active, 'noop', false);
END;
$$;

-- ── 8. Strict Grants (service_role ONLY) ────────────────────────────────────

DO $grants$
DECLARE
  fn text;
  fns text[] := ARRAY[
    'public.sa_e1_list_subscriptions(uuid,text,text,integer,integer)',
    'public.sa_e1_list_invoices_v2(uuid,text,text,text,text,integer,integer)',
    'public.sa_e1_list_audit_logs_v2(uuid,text,text,text,text,integer,integer)',
    'public.sa_e1_company_authority_outbox(uuid,uuid,integer)',
    'public.sa_e1_global_lookup(uuid,text,integer)',
    'public.sa_e1_list_operators_v2(uuid)',
    'public.sa_e1_find_auth_user_by_email(uuid,text)',
    'public.sa_e1_upsert_operator(uuid,uuid,text,text,text)',
    'public.sa_e1_set_operator_active(uuid,uuid,boolean,text)'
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
    REVOKE ALL ON FUNCTION superadmin_ops_private.require_superadmin_writer(uuid) FROM lms_sandbox;
  END IF;
END
$grants$;

COMMIT;
