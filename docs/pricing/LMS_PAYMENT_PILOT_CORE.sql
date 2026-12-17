CREATE TABLE lms_owner_private.payment_pilot (
  subject uuid PRIMARY KEY,
  company_id uuid NOT NULL UNIQUE,
  member_id uuid NOT NULL UNIQUE,
  plan_id uuid NOT NULL CHECK (plan_id IN ('5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1101','5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1102')),
  expires_at timestamptz NOT NULL,
  invoice uuid UNIQUE,
  requested_at timestamptz,
  merchant text,
  reference text UNIQUE,
  paid_at timestamptz
);
ALTER TABLE lms_owner_private.payment_pilot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lms_owner_private.payment_pilot FROM PUBLIC, anon, authenticated, service_role, lms_sandbox;

CREATE FUNCTION public.lms_payment_pilot(p_action text, p_subject uuid DEFAULT NULL, p_session uuid DEFAULT NULL,
  p_plan uuid DEFAULT NULL, p_invoice uuid DEFAULT NULL, p_reference text DEFAULT NULL,
  p_merchant text DEFAULT NULL, p_amount integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r lms_owner_private.payment_pilot; address text; fresh boolean := false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN NULL; END IF;
  IF p_action='paid' THEN
    UPDATE lms_owner_private.payment_pilot SET paid_at=coalesce(paid_at,now())
      WHERE invoice=p_invoice AND reference=p_reference AND merchant=p_merchant
        AND p_amount=CASE WHEN plan_id='5dc6f4d0-6ef8-4b61-9950-7b4b1e8a1101' THEN 119000 ELSE 299000 END;
    RETURN to_jsonb(FOUND);
  END IF;
  SELECT t.* INTO r FROM lms_owner_private.payment_pilot t
    JOIN public.companies c ON c.id=t.company_id AND c.status='active'
    JOIN public.company_memberships m ON m.id=t.member_id AND m.company_id=c.id AND m.role='owner'
      AND m.core_auth_user_id=t.subject AND m.status='active' AND m.revoked_at IS NULL
    JOIN public.company_portal_instances i ON i.company_id=c.id AND i.portal_type='stock' AND i.lifecycle_status='reserved'
    JOIN auth.sessions s ON s.id=p_session AND s.user_id=t.subject AND s.oauth_client_id IS NULL
      AND (s.not_after IS NULL OR s.not_after>now())
    WHERE t.subject=p_subject AND t.expires_at>now() FOR UPDATE OF t;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT email INTO address FROM auth.users WHERE id=p_subject AND deleted_at IS NULL AND email_confirmed_at IS NOT NULL
    AND (banned_until IS NULL OR banned_until<=now()) AND NOT coalesce(is_anonymous,false);
  IF address IS NULL THEN RETURN NULL; END IF;
  IF p_action='view' THEN
    RETURN jsonb_build_object('plan',r.plan_id,'paid',r.paid_at IS NOT NULL,'pending',r.invoice IS NOT NULL);
  END IF;
  IF p_plan IS DISTINCT FROM r.plan_id OR r.paid_at IS NOT NULL OR nullif(p_merchant,'') IS NULL THEN RETURN NULL; END IF;
  IF p_action='start' THEN
    IF r.invoice IS NULL THEN
      UPDATE lms_owner_private.payment_pilot SET invoice=gen_random_uuid(),requested_at=now(),merchant=p_merchant
        WHERE subject=p_subject RETURNING * INTO r;
      fresh := true;
    ELSIF r.merchant IS DISTINCT FROM p_merchant OR r.reference IS NULL THEN RETURN NULL;
    END IF;
    RETURN jsonb_build_object('invoice',r.invoice,'reference',r.reference,'email',address,'fresh',fresh);
  ELSIF p_action='link' AND r.invoice=p_invoice AND r.merchant=p_merchant AND r.reference IS NULL
    AND p_reference ~ '^[A-Za-z0-9]{1,100}$' THEN
    UPDATE lms_owner_private.payment_pilot SET reference=p_reference WHERE subject=p_subject;
    RETURN to_jsonb(FOUND);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.lms_payment_pilot(text,uuid,uuid,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lms_payment_pilot(text,uuid,uuid,uuid,uuid,text,text,integer) TO service_role;
