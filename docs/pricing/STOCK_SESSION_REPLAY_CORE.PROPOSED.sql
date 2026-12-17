-- Core E1 proposal for WZ08. Preserve the original function, grants and session guards.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '20s';

DO $patch$
DECLARE
  target regprocedure := 'public.core_stock_membership_select_session(uuid,uuid,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid,bigint)'::regprocedure;
  definition text;
  old_owner constant text := 'res.stock_tenant_id, member.core_subject,';
  verified_owner constant text := $sql$res.stock_tenant_id,
      (SELECT owner_member.core_subject FROM wz08_v2_membership.memberships owner_member
       WHERE owner_member.id = res.owner_membership_id AND owner_member.company_id = res.company_id
         AND owner_member.revoked_at IS NULL AND owner_member.role = 'admin'),$sql$;
  old_statement constant text := 'UPDATE stock_membership_private.sessions SET pair_id=mirror_pair WHERE stock_session=p_stock_session;';
  check_session constant text := $sql$IF EXISTS (
    SELECT 1 FROM stock_membership_private.sessions s
    WHERE s.stock_session = p_stock_session
      AND (s.pair_id IS DISTINCT FROM mirror_pair
        OR s.core_session IS DISTINCT FROM p_core_session
        OR s.revoked_at IS NOT NULL OR s.expires_at <= clock_timestamp())
  ) THEN
    RAISE EXCEPTION 'STOCK_MEMBERSHIP_SESSION_CONFLICT';
  END IF;$sql$;
BEGIN
  SELECT pg_get_functiondef(oid) INTO definition FROM pg_proc
  WHERE oid = target AND current_user = 'postgres' AND proowner = current_user::regrole
    AND prosecdef AND proconfig = ARRAY['search_path=""']
    AND md5(prosrc) = 'e772a95f22572c1652fd7cca3e426c33';
  IF definition IS NULL OR cardinality(string_to_array(definition, old_statement)) <> 2
    OR cardinality(string_to_array(definition, old_owner)) <> 2 THEN
    RAISE EXCEPTION 'STOCK_SESSION_REPLAY_BASELINE_DENIED';
  END IF;
  -- If an employee signs in first, only the registered Owner can own the mirror.
  definition := replace(definition, old_owner, verified_owner);
  EXECUTE replace(definition, old_statement, check_session);
END $patch$;

COMMIT;
