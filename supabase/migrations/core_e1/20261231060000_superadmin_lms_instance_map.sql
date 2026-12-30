-- ============================================================================
-- Migration: Superadmin LMS Reservation -> Company Mapping RPC
-- Target DB: Core E1 (mcvekinhgcqygfddyifs)
-- Status: LOCAL ONLY — DO NOT APPLY WITHOUT OWNER AUTHORIZATION
--
-- Lets Superadmin map Learn's non-PII `reservation_id` from `lms_owner_private.pilot_tenants`
-- to Core E1 `company_id` strictly via `public.company_portal_instances`.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE OR REPLACE FUNCTION public.sa_e1_lms_instance_map(p_actor uuid)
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
    'reservation_id', pi.id,
    'company_id', pi.company_id,
    'company_name', c.display_name,
    'lifecycle_status', pi.lifecycle_status
  )), '[]'::jsonb)
  INTO v_items
  FROM public.company_portal_instances pi
  JOIN public.companies c ON c.id = pi.company_id
  WHERE pi.portal_type = 'lms';

  RETURN v_items;
END;
$$;

DO $grants$
BEGIN
  REVOKE ALL ON FUNCTION public.sa_e1_lms_instance_map(uuid) FROM PUBLIC, anon, authenticated;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_sandbox') THEN
    REVOKE ALL ON FUNCTION public.sa_e1_lms_instance_map(uuid) FROM lms_sandbox;
  END IF;
  GRANT EXECUTE ON FUNCTION public.sa_e1_lms_instance_map(uuid) TO service_role;
END
$grants$;

COMMIT;
