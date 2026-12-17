BEGIN;
CREATE FUNCTION public.core_lms_owner_binding(p_subject uuid, p_session uuid, p_client uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('id', b.id, 'lms_subject', b.lms_subject,
    'lms_tenant', b.lms_tenant, 'billing_tenant', b.billing_tenant, 'revision', b.revision)
  FROM lms_owner_private.current_bindings b
  JOIN auth.sessions s ON s.user_id = b.core_subject AND s.id = p_session
  JOIN auth.users u ON u.id = s.user_id
  WHERE auth.role() = 'service_role' AND b.core_subject = p_subject
    AND s.oauth_client_id IS NOT DISTINCT FROM p_client
    AND (s.not_after IS NULL OR s.not_after > clock_timestamp())
    AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp())
    AND NOT coalesce(u.is_anonymous, false)
    AND coalesce(u.raw_app_meta_data->>'user_role','') <> 'superadmin'
$$;
REVOKE ALL ON FUNCTION public.core_lms_owner_binding(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.core_lms_owner_binding(uuid,uuid,uuid) TO service_role;
COMMIT;
