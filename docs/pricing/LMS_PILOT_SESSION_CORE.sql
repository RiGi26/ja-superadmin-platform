CREATE TABLE lms_owner_private.pilot_sessions (
  code_hash text PRIMARY KEY CHECK(code_hash ~ '^[a-f0-9]{64}$'),
  session_hash text UNIQUE CHECK(session_hash ~ '^[a-f0-9]{64}$'),
  invoice uuid NOT NULL REFERENCES lms_owner_private.pilot_reservations(invoice),
  core_session uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz
);
ALTER TABLE lms_owner_private.pilot_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lms_owner_private.pilot_sessions FROM PUBLIC,anon,authenticated,service_role,lms_sandbox;

CREATE VIEW lms_owner_private.active_pilot_owners WITH (security_invoker=true) AS
SELECT p.invoice,p.reservation_id,p.plan_id,p.subject,s.id AS core_session,
  least(p.expires_at,s.not_after) AS expires_at
FROM lms_owner_private.paid_pilot_candidates p
JOIN lms_owner_private.pilot_reservations r USING(invoice,reservation_id,subject,company_id,member_id,plan_id,paid_at)
JOIN auth.sessions s ON s.user_id=p.subject AND s.oauth_client_id IS NULL
  AND (s.not_after IS NULL OR s.not_after>now());
REVOKE ALL ON lms_owner_private.active_pilot_owners FROM PUBLIC,anon,authenticated,service_role,lms_sandbox;

CREATE FUNCTION public.lms_pilot_session(p_action text,p_hash text DEFAULT NULL,p_new_hash text DEFAULT NULL,
  p_subject uuid DEFAULT NULL,p_session uuid DEFAULT NULL,p_until timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_row record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN NULL; END IF;
  IF p_action IN ('check','issue') THEN
    SELECT * INTO owner_row FROM lms_owner_private.active_pilot_owners
      WHERE subject=p_subject AND core_session=p_session;
    IF NOT FOUND OR p_until IS NULL OR p_until<=clock_timestamp() THEN RETURN NULL; END IF;
    IF p_action='issue' THEN
      INSERT INTO lms_owner_private.pilot_sessions(code_hash,invoice,core_session,expires_at)
      VALUES(p_hash,owner_row.invoice,p_session,least(owner_row.expires_at,now()+interval '15 minutes'));
    END IF;
    RETURN 'true'::jsonb;
  ELSIF p_action='close' THEN
    UPDATE lms_owner_private.pilot_sessions SET revoked_at=clock_timestamp()
      WHERE session_hash=p_hash AND revoked_at IS NULL;
    RETURN 'true'::jsonb;
  ELSIF p_action='exchange' AND p_new_hash IS NOT NULL AND p_new_hash<>p_hash THEN
    UPDATE lms_owner_private.pilot_sessions t SET consumed_at=clock_timestamp(),session_hash=p_new_hash
    FROM lms_owner_private.active_pilot_owners a
    WHERE t.code_hash=p_hash AND t.consumed_at IS NULL AND t.revoked_at IS NULL
      AND t.issued_at>clock_timestamp()-interval '60 seconds' AND t.expires_at>clock_timestamp()
      AND t.invoice=a.invoice AND t.core_session=a.core_session
    RETURNING a.reservation_id,a.plan_id,t.expires_at INTO owner_row;
  ELSIF p_action='read' THEN
    SELECT a.reservation_id,a.plan_id,t.expires_at INTO owner_row
    FROM lms_owner_private.pilot_sessions t JOIN lms_owner_private.active_pilot_owners a USING(invoice,core_session)
    WHERE t.session_hash=p_hash AND t.consumed_at IS NOT NULL AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp();
  ELSE RETURN NULL;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(owner_row);
END $$;
REVOKE ALL ON FUNCTION public.lms_pilot_session(text,text,text,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,lms_sandbox;
GRANT EXECUTE ON FUNCTION public.lms_pilot_session(text,text,text,uuid,uuid,timestamptz) TO service_role;
