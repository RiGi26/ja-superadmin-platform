-- Stage 2 additive Core E1 authority revocation outbox proposal.
-- Local proposal ONLY — do NOT apply to production mcvekinhgcqygfddyifs without Owner approval.
-- Mirrors STOCK_MEMBER_DELIVERY_CORE.PROPOSED.sql conventions.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '20s';

DO $preflight$ BEGIN
  IF to_regnamespace('stock_membership_private') IS NULL
    OR to_regclass('stock_membership_private.resources') IS NULL
    OR to_regprocedure('stock_membership_private.immutable()') IS NULL
    OR to_regclass('stock_membership_private.authority_outbox') IS NOT NULL
  THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_BASELINE_DENIED'; END IF;
END $preflight$;

CREATE TABLE stock_membership_private.authority_outbox (
  id uuid PRIMARY KEY,
  event_type text NOT NULL CHECK (event_type IN (
    'session_revoked','subject_revoked','member_revoked','owner_revoked',
    'role_changed','company_suspended','company_cancelled','plan_changed','company_updated'
  )),
  company_id uuid,
  core_subject uuid,
  payload jsonb NOT NULL,
  receipt jsonb,
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX stock_authority_outbox_pending_idx
  ON stock_membership_private.authority_outbox(created_at, id)
  WHERE acknowledged_at IS NULL;

ALTER TABLE stock_membership_private.authority_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_membership_private.authority_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE stock_membership_private.authority_outbox FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER authority_outbox_no_delete
  BEFORE DELETE OR TRUNCATE ON stock_membership_private.authority_outbox
  FOR EACH STATEMENT EXECUTE FUNCTION stock_membership_private.immutable();

CREATE FUNCTION public.core_stock_authority_enqueue(p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='1ms' AS $fn$
DECLARE
  v_keys text[];
  v_id uuid;
  v_type text;
  v_company uuid;
  v_instance uuid;
  v_member uuid;
  v_subject uuid;
  v_session uuid;
  v_min_rev bigint;
  c_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  v_field text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_DENIED';
  END IF;
  SELECT array_agg(key ORDER BY key) INTO v_keys FROM jsonb_object_keys(p_payload) key;
  IF v_keys IS DISTINCT FROM ARRAY['companyId','coreSessionId','coreSubject','eventId','eventType','instanceId','kind','membershipId','minRevision','occurredAt']
    OR p_payload->>'kind' IS DISTINCT FROM 'stock_authority_event_v1'
    OR p_payload->>'eventType' NOT IN (
      'session_revoked','subject_revoked','member_revoked','owner_revoked',
      'role_changed','company_suspended','company_cancelled','plan_changed','company_updated'
    )
    OR jsonb_typeof(p_payload->'occurredAt') IS DISTINCT FROM 'string'
    OR p_payload->>'occurredAt' !~ '^\d{4}-\d\d-\d\dT'
  THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_INVALID'; END IF;

  FOREACH v_field IN ARRAY ARRAY['eventId','companyId','instanceId','membershipId','coreSubject','coreSessionId'] LOOP
    IF jsonb_typeof(p_payload->v_field) = 'null' THEN
      IF v_field = 'eventId' THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_INVALID'; END IF;
    ELSIF jsonb_typeof(p_payload->v_field) IS DISTINCT FROM 'string' OR p_payload->>v_field !~ c_uuid_re THEN
      RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_INVALID';
    END IF;
  END LOOP;

  IF jsonb_typeof(p_payload->'minRevision') = 'number' THEN
    v_min_rev := (p_payload->>'minRevision')::bigint;
    IF v_min_rev < 1 THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_INVALID'; END IF;
  ELSIF jsonb_typeof(p_payload->'minRevision') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_INVALID';
  END IF;

  v_id := (p_payload->>'eventId')::uuid;
  v_type := p_payload->>'eventType';
  v_company := (p_payload->>'companyId')::uuid;
  v_instance := (p_payload->>'instanceId')::uuid;
  v_member := (p_payload->>'membershipId')::uuid;
  v_subject := (p_payload->>'coreSubject')::uuid;
  v_session := (p_payload->>'coreSessionId')::uuid;

  IF (v_type = 'session_revoked' AND (v_session IS NULL OR v_subject IS NULL))
    OR (v_type = 'subject_revoked' AND v_subject IS NULL)
    OR (v_type = 'member_revoked' AND (v_company IS NULL OR v_instance IS NULL OR v_member IS NULL OR v_subject IS NULL))
    OR (v_type = 'owner_revoked' AND (v_company IS NULL OR v_instance IS NULL OR v_member IS NULL))
    OR (v_type = 'role_changed' AND (v_company IS NULL OR v_instance IS NULL OR v_member IS NULL OR v_subject IS NULL OR v_min_rev IS NULL))
    OR (v_type IN ('company_suspended','company_cancelled','plan_changed','company_updated') AND (v_company IS NULL OR v_instance IS NULL))
  THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_SCOPE_INVALID'; END IF;

  INSERT INTO stock_membership_private.authority_outbox(id, event_type, company_id, core_subject, payload)
    VALUES (v_id, v_type, v_company, v_subject, p_payload)
  ON CONFLICT (id) DO NOTHING;

  RETURN v_id;
END $fn$;

CREATE FUNCTION public.core_stock_authority_enqueue_for_tenant(
  p_event_id uuid,
  p_core_tenant_id uuid,
  p_event_type text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='1ms' AS $fn$
DECLARE
  v_res stock_membership_private.resources%ROWTYPE;
  v_payload jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR p_event_id IS NULL OR p_core_tenant_id IS NULL
    OR p_event_type NOT IN ('company_suspended','company_cancelled','plan_changed','company_updated')
  THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_DENIED'; END IF;

  SELECT * INTO v_res FROM stock_membership_private.resources
    WHERE core_tenant_id = p_core_tenant_id AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;

  v_payload := jsonb_build_object(
    'kind', 'stock_authority_event_v1',
    'eventId', p_event_id,
    'eventType', p_event_type,
    'companyId', v_res.company_id,
    'instanceId', v_res.instance_id,
    'membershipId', NULL,
    'coreSubject', NULL,
    'coreSessionId', NULL,
    'minRevision', NULL,
    'occurredAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  RETURN public.core_stock_authority_enqueue(v_payload);
END $fn$;

CREATE FUNCTION public.core_stock_authority_pending() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $fn$
  SELECT coalesce(jsonb_agg(id ORDER BY urgent DESC, created_at, id), '[]'::jsonb) FROM (
    SELECT o.id, o.created_at,
      (o.event_type IN ('session_revoked','subject_revoked','member_revoked','owner_revoked')) AS urgent
    FROM stock_membership_private.authority_outbox o
    WHERE auth.role() = 'service_role' AND o.acknowledged_at IS NULL
    ORDER BY urgent DESC, o.created_at, o.id
    LIMIT 20
  ) pending;
$fn$;

CREATE FUNCTION public.core_stock_authority_delivery(p_event uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $fn$
  SELECT o.payload FROM stock_membership_private.authority_outbox o
  WHERE o.id = p_event AND auth.role() = 'service_role' AND o.acknowledged_at IS NULL;
$fn$;

CREATE FUNCTION public.core_stock_authority_ack(p_event uuid, p_receipt jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='1ms' AS $fn$
DECLARE
  v_row stock_membership_private.authority_outbox%ROWTYPE;
  v_keys text[];
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR jsonb_typeof(p_receipt) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_ACK_DENIED';
  END IF;
  SELECT * INTO v_row FROM stock_membership_private.authority_outbox WHERE id = p_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_ACK_DENIED'; END IF;
  SELECT array_agg(key ORDER BY key) INTO v_keys FROM jsonb_object_keys(p_receipt) key;
  IF v_keys IS DISTINCT FROM ARRAY['affectedLeases','affectedSessions','appliedAt','eventId','eventType','status']
    OR p_receipt->>'status' IS DISTINCT FROM 'applied'
    OR p_receipt->'eventId' IS DISTINCT FROM v_row.payload->'eventId'
    OR p_receipt->'eventType' IS DISTINCT FROM v_row.payload->'eventType'
  THEN RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_ACK_DENIED'; END IF;

  IF v_row.acknowledged_at IS NOT NULL THEN
    IF v_row.receipt IS DISTINCT FROM p_receipt THEN
      RAISE EXCEPTION 'CORE_STOCK_AUTHORITY_ACK_CONFLICT';
    END IF;
    RETURN true;
  END IF;

  UPDATE stock_membership_private.authority_outbox
    SET receipt = p_receipt, acknowledged_at = clock_timestamp()
    WHERE id = p_event AND acknowledged_at IS NULL;
  RETURN true;
END $fn$;

REVOKE ALL ON FUNCTION
  public.core_stock_authority_enqueue(jsonb),
  public.core_stock_authority_enqueue_for_tenant(uuid, uuid, text),
  public.core_stock_authority_pending(),
  public.core_stock_authority_delivery(uuid),
  public.core_stock_authority_ack(uuid, jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.core_stock_authority_enqueue(jsonb),
  public.core_stock_authority_enqueue_for_tenant(uuid, uuid, text),
  public.core_stock_authority_pending(),
  public.core_stock_authority_delivery(uuid),
  public.core_stock_authority_ack(uuid, jsonb)
TO service_role;

COMMIT;
