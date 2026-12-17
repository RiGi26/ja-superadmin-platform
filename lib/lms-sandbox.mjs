import { randomUUID } from 'node:crypto'
import { provisionOwner } from './lms-provision.mjs'

export async function startSandbox({ledger, core, gateway}, mapping, planId, email) {
  const {binding,company,reservation,subject,member,user,tenant}=mapping
  const owner=await core.query(`select 1 from public.company_memberships m
    join public.companies c on c.id=m.company_id and c.status='active'
    join public.company_portal_instances i on i.company_id=c.id
    where m.id=$1 and m.company_id=$2 and m.core_auth_user_id=$3 and m.role='owner'
      and m.status='active' and m.revoked_at is null and i.id=$4
      and i.portal_type='lms' and i.lifecycle_status='reserved'`,[member,company,subject,reservation])
  if(owner.rows.length!==1) throw Error('OWNER_REQUIRED')
  const pending=await ledger.query(`select o.reference,o.plan_id,o.invoice_id,o.paid_at,o.merchant
    from lms_billing_private.sandbox_orders o join lms_billing_private.approvals a on a.binding_id=o.binding_id
    where o.binding_id=$1 and a.subject=$2 and a.tenant_id=$3 and a.company_id=$4 and a.reservation_id=$5
      and a.revoked_at is null and o.delivered_at is null and o.member_id=$6 and o.lms_user=$7`,
    [binding,subject,tenant,company,reservation,member,user])
  if(pending.rows.length){
    const prior=pending.rows[0]
    if(prior.paid_at || !prior.reference || prior.merchant!==gateway.merchant || prior.plan_id!==planId)
      throw Error('CHECKOUT_PENDING')
    return {order:'DK-LMS-'+prior.invoice_id,redirect:gateway.redirect(prior.reference)}
  }
  const invoice=randomUUID()
  const order='DK-LMS-'+invoice
  const amount=await ledger.transaction(async db=>{
    const found=await db.query(`insert into public.subscription_invoices
      (id,tenant_id,subscription_id,plan_id,period,amount,status)
      select $1,t.id,s.id,p.id,'monthly',p.price_monthly,'unpaid'
      from lms_billing_private.approvals a join public.tenants t on t.id=a.tenant_id
      join public.tenant_subscriptions s on s.tenant_id=t.id
      join public.subscription_plans p on p.id=$2
      where a.binding_id=$3 and a.company_id=$4 and a.reservation_id=$5 and a.subject=$6
        and a.tenant_id=$7 and a.member_id=$8 and a.lms_user=$9 and a.revoked_at is null and t.platform='lms'
        and t.status in ('active','trial') and t.cancelled_at is null and t.suspended_at is null
        and s.status in ('active','trial') and s.cancelled_at is null
        and (s.plan_id is null or s.plan_id=p.id)
        and p.platform='lms' and p.is_active and p.is_for_sale and p.offer_version='lms-2026-12-v2'
      returning amount`,[invoice,planId,binding,company,reservation,subject,tenant,member,user])
    if(found.rows.length!==1)throw Error('CHECKOUT_DENIED')
    await db.query(`insert into lms_billing_private.sandbox_orders
      (invoice_id,binding_id,member_id,lms_user,plan_id,merchant) values ($1,$2,$3,$4,$5,$6)`,
      [invoice,binding,member,user,planId,gateway.merchant])
    return found.rows[0].amount
  })
  const reference=await gateway.create(order,email,amount)
  const redirect=gateway.redirect(reference)
  await ledger.query('update lms_billing_private.sandbox_orders set reference=$1 where invoice_id=$2 and reference is null',[reference,invoice])
  return {order,redirect}
}

export async function settleSandbox(context, form) {
  const {gateway,ledger}=context
  const {order,reference,amount,code}=gateway.verify(form)
  if(!order.startsWith('DK-LMS-') || code!=='00') throw Error('PAYMENT_UNCONFIRMED')
  const invoice=order.slice(7)
  if(await gateway.status(order,reference,amount)!=='00') throw Error('PAYMENT_UNCONFIRMED')
  const mapping=await ledger.transaction(async db=>{
    const {rows}=await db.query(`select a.subject,a.binding_id as binding,a.tenant_id as tenant,
      a.company_id as company,a.reservation_id as reservation,o.member_id as member,o.lms_user as "user",
      o.paid_at,o.delivered_at,i.status,i.subscription_id,i.plan_id,p.tier
      from lms_billing_private.sandbox_orders o
      join lms_billing_private.approvals a on o.binding_id=a.binding_id and a.revoked_at is null
      join public.subscription_invoices i on i.id=o.invoice_id and i.plan_id=o.plan_id and i.tenant_id=a.tenant_id
      join public.subscription_plans p on p.id=o.plan_id and p.offer_version='lms-2026-12-v2'
      where o.invoice_id=$1 and o.reference=$2 and o.merchant=$3 and a.member_id=o.member_id and a.lms_user=o.lms_user and i.amount=$4 and p.price_monthly=i.amount
        and i.period='monthly' and p.platform='lms' and p.is_active for update of o,i,a`,[invoice,reference,gateway.merchant,amount])
    const item=rows[0]
    if(!item || item.status!==(item.paid_at?'paid':'unpaid'))throw Error('ORDER_CONFLICT')
    if(item.paid_at)return item
    const sub=await db.query(`update public.tenant_subscriptions set
      current_period_start=case when status='active' then coalesce(current_period_start,now()) else now() end,
      current_period_end=(case when status='active' then greatest(now(),current_period_end) else now() end)+interval '1 month',
      plan_id=$1,status='active',trial_ends_at=null,updated_at=now()
      where id=$2 and tenant_id=$3 and (plan_id is null or plan_id=$1)
        and status in ('active','trial') and cancelled_at is null returning id`,[item.plan_id,item.subscription_id,item.tenant])
    const tenant=await db.query(`update public.tenants set status='active',plan_tier=$2,trial_ends_at=null
      where id=$1 and platform='lms' and status in ('active','trial') and suspended_at is null and cancelled_at is null
      returning id`,[item.tenant,item.tier])
    if(sub.rows.length!==1 || tenant.rows.length!==1)throw Error('SUBSCRIPTION_CONFLICT')
    await db.query("update public.subscription_invoices set status='paid',paid_at=now(),payment_type='duitku_sandbox' where id=$1",[invoice])
    await db.query('update lms_billing_private.sandbox_orders set paid_at=now() where invoice_id=$1',[invoice])
    return item
  })
  if(!mapping.delivered_at){
    await provisionOwner(context,mapping)
    await ledger.query('update lms_billing_private.sandbox_orders set delivered_at=now() where invoice_id=$1 and delivered_at is null',[invoice])
  }
  return mapping.binding
}
