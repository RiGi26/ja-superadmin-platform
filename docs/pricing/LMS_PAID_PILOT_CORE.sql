CREATE VIEW lms_owner_private.paid_pilot_candidates WITH (security_invoker = true) AS
SELECT p.invoice, p.subject, p.company_id, p.member_id, p.plan_id, p.paid_at, p.expires_at,
       r.id AS reservation_id
FROM lms_owner_private.payment_pilot p
JOIN public.companies c ON c.id=p.company_id AND c.status='active'
JOIN public.company_memberships m ON m.id=p.member_id AND m.company_id=c.id
  AND m.core_auth_user_id=p.subject AND m.role='owner' AND m.status='active' AND m.revoked_at IS NULL
JOIN auth.users u ON u.id=p.subject AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
  AND u.is_anonymous IS FALSE AND (u.banned_until IS NULL OR u.banned_until<=now())
JOIN public.company_portal_instances stock ON stock.company_id=c.id
  AND stock.portal_type='stock' AND stock.lifecycle_status='reserved'
LEFT JOIN public.company_portal_instances r ON r.company_id=c.id
  AND r.portal_type='lms' AND r.lifecycle_status='reserved'
WHERE p.invoice IS NOT NULL AND p.reference ~ '^[A-Za-z0-9]{1,100}$'
  AND nullif(trim(p.merchant),'') IS NOT NULL AND p.requested_at<=p.paid_at
  AND p.paid_at<=now() AND p.expires_at>now()
  AND NOT EXISTS (SELECT FROM lms_owner_private.bindings b
    WHERE b.company_id=c.id OR b.core_subject=p.subject);

REVOKE ALL ON lms_owner_private.paid_pilot_candidates FROM PUBLIC, anon, authenticated, service_role, lms_sandbox;
