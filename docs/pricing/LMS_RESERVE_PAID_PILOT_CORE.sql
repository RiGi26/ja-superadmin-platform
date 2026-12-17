CREATE TABLE lms_owner_private.pilot_reservations (
  invoice uuid PRIMARY KEY REFERENCES lms_owner_private.payment_pilot(invoice),
  company_id uuid UNIQUE NOT NULL REFERENCES public.companies(id),
  reservation_id uuid UNIQUE NOT NULL REFERENCES public.company_portal_instances(id),
  subject uuid UNIQUE NOT NULL,
  member_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  paid_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE lms_owner_private.pilot_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lms_owner_private.pilot_reservations FROM PUBLIC,anon,authenticated,service_role,lms_sandbox;
CREATE TRIGGER immutable_receipt BEFORE UPDATE OR DELETE ON lms_owner_private.pilot_reservations
  FOR EACH ROW EXECUTE FUNCTION core_registry_private.reject_audit_change();

CREATE FUNCTION public.lms_reserve_paid_pilot() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  candidate record;
  instance public.company_portal_instances;
  created integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'DENIED'; END IF;
  FOR candidate IN
    SELECT v.* FROM lms_owner_private.paid_pilot_candidates v
    JOIN lms_owner_private.payment_pilot p ON p.invoice=v.invoice
    JOIN public.companies c ON c.id=v.company_id
    JOIN public.company_memberships m ON m.id=v.member_id
    JOIN wz08_core_dev_v2.origins o ON o.company_id=c.id AND o.membership_id=m.id
      AND o.core_subject=v.subject AND o.managed_store
    JOIN public.company_portal_instances stock ON stock.id=o.reservation_id
      AND stock.company_id=c.id AND stock.portal_type='stock' AND stock.lifecycle_status='reserved'
    WHERE v.reservation_id IS NULL
    ORDER BY c.id FOR UPDATE OF p,c,m,stock
  LOOP
    IF NOT EXISTS (SELECT FROM lms_owner_private.paid_pilot_candidates
      WHERE invoice=candidate.invoice AND reservation_id IS NULL AND expires_at>clock_timestamp()) THEN CONTINUE; END IF;
    instance.id:=gen_random_uuid();
    instance.company_id:=candidate.company_id;
    instance.portal_type:='lms';
    instance.lifecycle_status:='reserved';
    instance.created_at:=now();
    INSERT INTO wz08_core_dev_v2.graph_permits
      (transaction_id,relation_name,operation,record_id,command_id,prior,successor)
      VALUES(pg_current_xact_id(),'company_portal_instances','INSERT',instance.id,candidate.invoice,'{}',to_jsonb(instance));
    INSERT INTO public.company_portal_instances SELECT instance.*;
    IF EXISTS (SELECT FROM wz08_core_dev_v2.graph_permits WHERE transaction_id=pg_current_xact_id()
      AND record_id=instance.id) THEN RAISE EXCEPTION 'UNCONSUMED_PERMIT'; END IF;
    INSERT INTO lms_owner_private.pilot_reservations
      (invoice,company_id,reservation_id,subject,member_id,plan_id,paid_at)
      VALUES(candidate.invoice,candidate.company_id,instance.id,candidate.subject,candidate.member_id,candidate.plan_id,candidate.paid_at);
    created:=created+1;
  END LOOP;
  RETURN created;
END $$;
REVOKE ALL ON FUNCTION public.lms_reserve_paid_pilot() FROM PUBLIC,anon,authenticated,lms_sandbox;
GRANT EXECUTE ON FUNCTION public.lms_reserve_paid_pilot() TO service_role;

