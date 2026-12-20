CREATE FUNCTION public.lms_pilot_expired(p_subject uuid,p_session uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT auth.role() IS NOT DISTINCT FROM 'service_role' AND EXISTS (
    SELECT FROM lms_owner_private.payment_pilot p
    JOIN lms_owner_private.pilot_reservations r USING(invoice,subject,company_id,member_id,plan_id,paid_at)
    JOIN public.companies c ON c.id=p.company_id AND c.status='active'
    JOIN public.company_memberships m ON m.id=p.member_id AND m.company_id=c.id
      AND m.core_auth_user_id=p.subject AND m.role='owner' AND m.status='active' AND m.revoked_at IS NULL
    JOIN public.company_portal_instances i ON i.id=r.reservation_id AND i.company_id=c.id
      AND i.portal_type='lms' AND i.lifecycle_status='reserved'
    JOIN auth.users u ON u.id=p.subject AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
      AND u.is_anonymous IS FALSE AND (u.banned_until IS NULL OR u.banned_until<=now())
    JOIN auth.sessions s ON s.user_id=u.id AND s.id=p_session AND s.oauth_client_id IS NULL
      AND (s.not_after IS NULL OR s.not_after>now())
    WHERE p.subject=p_subject AND p.paid_at<=p.expires_at AND p.expires_at<=now()
      AND NOT EXISTS (SELECT FROM lms_owner_private.bindings b
        WHERE b.company_id=c.id OR b.core_subject=p.subject)
  )
$$;
REVOKE ALL ON FUNCTION public.lms_pilot_expired(uuid,uuid) FROM PUBLIC,anon,authenticated,lms_sandbox;
GRANT EXECUTE ON FUNCTION public.lms_pilot_expired(uuid,uuid) TO service_role;
