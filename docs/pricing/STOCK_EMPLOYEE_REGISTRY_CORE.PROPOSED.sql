-- Core WZ08 proposal. Only confirmed Stock employees enter the SSO registry.
-- Leaves admission, payment, seat limits, delivery and feature settings unchanged.
BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='20s';
DO $preflight$
BEGIN
 IF current_user <> 'postgres' OR NOT pg_try_advisory_xact_lock(hashtextextended('core_registry_writes',0))
   OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='wz08_v2_membership.memberships'::regclass
     AND tgname='membership_revoke_only' AND tgfoid='wz08_v2_membership.guard_revoke()'::regprocedure
     AND tgenabled='O' AND tgtype=19 AND tgqual IS NULL)
   OR NOT EXISTS (SELECT 1 FROM stock_membership_private.operator_invitation_settings WHERE singleton AND NOT enabled)
   OR NOT EXISTS (SELECT 1 FROM stock_membership_private.operator_commit_settings WHERE singleton AND NOT enabled)
   OR NOT EXISTS (SELECT 1 FROM stock_membership_private.lifecycle_settings WHERE singleton AND NOT mutations_enabled AND NOT delivery_enabled)
   OR EXISTS (SELECT 1 FROM public.company_memberships m JOIN wz08_v2_membership.resources r USING(company_id)
     WHERE m.status='active' AND m.role='member' AND r.revoked_at IS NULL)
 THEN RAISE EXCEPTION 'STOCK_EMPLOYEE_REGISTRY_BASELINE_DENIED'; END IF;
END $preflight$;

CREATE FUNCTION wz08_v2_membership.accept_confirmed_employee()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE employee stock_membership_private.memberships%ROWTYPE; identity_id uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'EMPLOYEE_CONFIRM_DENIED'; END IF;
 SELECT m.* INTO STRICT employee
 FROM stock_membership_private.memberships m
 JOIN stock_membership_private.identity_pairs p ON p.id=m.pair_id AND p.core_subject=m.core_subject
   AND p.stock_subject=m.stock_subject AND p.revoked_at IS NULL
 JOIN stock_membership_private.operator_invitation_claims claim ON claim.id=NEW.id AND claim.membership_id=m.id
   AND claim.profile_id=m.profile_id AND claim.core_subject=m.core_subject AND claim.stock_subject=m.stock_subject
 JOIN stock_membership_private.operator_invitation_closures c ON c.id=claim.id AND c.state='activated'
 JOIN stock_membership_private.operator_invitations i ON i.id=claim.id AND i.company_id=m.company_id AND i.role=m.role
 JOIN public.company_memberships cm ON cm.id=m.id AND cm.company_id=m.company_id
   AND cm.core_auth_user_id=m.core_subject AND cm.role='member' AND cm.status='active'
 JOIN stock_membership_private.resources r ON r.company_id=m.company_id AND r.revoked_at IS NULL
   AND r.owner_membership_id=i.owner_membership_id AND r.instance_id=i.instance_id AND r.stock_tenant_id=i.stock_tenant_id
 JOIN wz08_v2_membership.resources v ON v.company_id=r.company_id AND v.instance_id=r.instance_id
   AND v.stock_tenant_id=r.stock_tenant_id AND v.core_tenant_id=r.core_tenant_id AND v.revoked_at IS NULL
   AND v.binding_id=r.binding_id AND v.binding_revision=r.binding_revision AND v.owner_membership_id=r.owner_membership_id
 JOIN wz08_v2_membership.memberships o ON o.id=v.owner_membership_id AND o.company_id=v.company_id
   AND o.core_subject=i.issuer_id AND o.role='admin' AND o.revoked_at IS NULL
 JOIN public.company_memberships oc ON oc.id=o.id AND oc.company_id=v.company_id
   AND oc.core_auth_user_id=o.core_subject AND oc.role='owner' AND oc.status='active'
 WHERE m.id=NEW.membership_id AND m.id<>v.owner_membership_id AND m.revoked_at IS NULL AND m.revision=1
   AND wz08_v2_billing.paid_creation_allowed(m.core_subject,m.stock_subject);
 INSERT INTO wz08_v2_membership.identity_pairs(id,core_subject,stock_subject)
 VALUES(employee.pair_id,employee.core_subject,employee.stock_subject) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT identity_id FROM wz08_v2_membership.identity_pairs
 WHERE core_subject=employee.core_subject AND stock_subject=employee.stock_subject AND revoked_at IS NULL;
 INSERT INTO wz08_v2_membership.memberships(id,company_id,core_subject,stock_subject,pair_id,profile_id,role,revision)
 VALUES(employee.id,employee.company_id,employee.core_subject,employee.stock_subject,identity_id,employee.profile_id,employee.role,employee.revision);
 RETURN NEW;
END $$;

CREATE FUNCTION wz08_v2_membership.guard_employee_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR pg_trigger_depth()<>2 OR OLD.revoked_at IS NOT NULL
   OR NEW.revoked_at IS NOT NULL OR OLD.role=NEW.role OR NEW.revision<>OLD.revision+1
   OR (to_jsonb(NEW)-'role'-'revision') IS DISTINCT FROM (to_jsonb(OLD)-'role'-'revision')
   OR NOT EXISTS (
     SELECT 1 FROM stock_membership_private.member_commands c
     JOIN stock_membership_private.memberships m ON m.id=c.membership_id AND m.company_id=c.company_id
     JOIN public.company_memberships cm ON cm.id=m.id AND cm.company_id=m.company_id AND cm.core_auth_user_id=m.core_subject
       AND cm.role='member' AND cm.status='active'
     JOIN stock_membership_private.operator_confirmations a ON a.membership_id=m.id
     JOIN wz08_v2_membership.resources r ON r.company_id=m.company_id AND r.owner_membership_id<>m.id AND r.revoked_at IS NULL
     JOIN public.company_memberships o ON o.id=r.owner_membership_id AND o.company_id=r.company_id
       AND o.core_auth_user_id=c.actor_id AND o.role='owner' AND o.status='active'
     WHERE m.id=NEW.id AND m.company_id=NEW.company_id AND m.role=NEW.role AND m.revision=NEW.revision
       AND m.core_subject=NEW.core_subject AND m.stock_subject=NEW.stock_subject AND m.profile_id=NEW.profile_id
       AND m.revoked_at IS NULL AND c.payload->>'action'='role' AND c.payload->>'previousRole'=OLD.role
       AND c.payload->>'role'=NEW.role AND (c.payload->>'revision')::bigint=NEW.revision
       AND (c.payload->>'previousRevision')::bigint=OLD.revision AND c.xmin=pg_current_xact_id()::xid)
 THEN RAISE EXCEPTION 'EMPLOYEE_ROLE_DENIED'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION wz08_v2_membership.apply_employee_command()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'EMPLOYEE_COMMAND_DENIED'; END IF;
 IF NEW.payload->>'action'='revoke' THEN
   UPDATE wz08_v2_membership.memberships v SET revoked_at=clock_timestamp()
   FROM stock_membership_private.memberships m, wz08_v2_membership.resources r
   WHERE v.id=NEW.membership_id AND v.company_id=NEW.company_id AND v.revoked_at IS NULL AND m.id=v.id
     AND m.company_id=v.company_id AND m.revoked_at IS NOT NULL AND r.company_id=v.company_id AND r.owner_membership_id<>v.id;
   IF NOT FOUND AND EXISTS (
     SELECT 1 FROM wz08_v2_membership.memberships WHERE company_id=NEW.company_id
       AND id=NEW.membership_id AND revoked_at IS NULL)
   THEN RAISE EXCEPTION 'EMPLOYEE_REVOKE_DENIED'; END IF;
 ELSIF NEW.payload->>'action'='role' THEN
   UPDATE wz08_v2_membership.memberships SET role=NEW.payload->>'role',revision=(NEW.payload->>'revision')::bigint
   WHERE id=NEW.membership_id AND company_id=NEW.company_id AND revoked_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'EMPLOYEE_PROJECTION_MISSING'; END IF;
 ELSE RAISE EXCEPTION 'EMPLOYEE_COMMAND_DENIED';
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION wz08_v2_membership.accept_confirmed_employee(),wz08_v2_membership.guard_employee_change(),wz08_v2_membership.apply_employee_command()
 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER stock_employee_confirm AFTER INSERT ON stock_membership_private.operator_confirmations
 FOR EACH ROW EXECUTE FUNCTION wz08_v2_membership.accept_confirmed_employee();
CREATE TRIGGER stock_employee_command AFTER INSERT ON stock_membership_private.member_commands
 FOR EACH ROW EXECUTE FUNCTION wz08_v2_membership.apply_employee_command();
DROP TRIGGER membership_revoke_only ON wz08_v2_membership.memberships;
CREATE TRIGGER membership_revoke_only BEFORE UPDATE ON wz08_v2_membership.memberships
 FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION wz08_v2_membership.guard_revoke();
CREATE TRIGGER stock_employee_guard BEFORE UPDATE ON wz08_v2_membership.memberships
 FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION wz08_v2_membership.guard_employee_change();
COMMIT;
