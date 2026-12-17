async function subscription(client, mapping, fresh) {
  const {data,error} = await client.rpc('lms_owner_subscription', {
    p_tenant:mapping.tenant, p_new:fresh, p_binding:mapping.binding, p_subject:mapping.subject,
    p_company:mapping.company, p_reservation:mapping.reservation
  }).abortSignal(AbortSignal.timeout(3500))
  if (error || !data || !data.name?.trim() || !data.slug?.trim() ||
      !(Date.parse(data.expires)>Date.now())) throw Error('SUBSCRIPTION_REQUIRED')
  return data
}

export async function provisionOwner({core,lms,billing}, mapping) {
  const {binding,company,reservation,member,subject,user,tenant} = mapping
  const ids = [binding,company,reservation,member,subject,user,tenant]
  return core.transaction(async tx => {
    await tx.query(`insert into lms_owner_private.bindings
      (id,company_id,reservation_id,owner_membership_id,core_subject,lms_subject,lms_tenant,
       billing_tenant,billing_source,revision)
      select $1,$2,$3,$4,$5,$6,$7,$7,'hxhusfkrlafxdnyasmsu',1
      where not exists(select 1 from lms_owner_private.bindings where id=$1)`,ids)
    const verify = async () => {
      const result = await tx.query(`select 1 from lms_owner_private.current_bindings b
        join auth.users u on u.id=b.core_subject
        where b.id=$1 and company_id=$2 and reservation_id=$3 and owner_membership_id=$4
          and core_subject=$5 and lms_subject=$6 and lms_tenant=$7 and billing_tenant=$7
          and revision=1 and u.deleted_at is null and u.email_confirmed_at is not null
          and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=now())`,ids)
      if (result.rows.length!==1) throw Error('OWNER_CONFLICT')
    }
    await verify()
    await lms.transaction(async db => {
      const identity = await db.query(`select 1 from auth.users u join auth.identities i on i.user_id=u.id
        where u.id=$1 and i.provider='custom:webzoka-lms' and i.identity_data->>'sub'=$2
        and u.deleted_at is null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
        and (u.banned_until is null or u.banned_until<=now())
        and not exists(select 1 from public.users where id=u.id)
        and not exists(select 1 from auth.identities other where other.user_id=u.id and other.id<>i.id)`,
        [user,subject])
      if (identity.rows.length!==1) throw Error('IDENTITY_CONFLICT')
      const receipt = [binding,tenant,company,reservation,subject,user]
      const prior = await db.query(`select 1 from lms_owner_private.provisions
        where binding_id=$1 and tenant_id=$2 and company_id=$3 and reservation_id=$4
        and subject=$5 and lms_subject=$6 for update`,receipt)
      const fresh = !prior.rows.length
      const plan = await subscription(billing,mapping,fresh)
      const tier = plan.tier==='basic'?'starter':'growth'
      const tenantTier = plan.tier==='basic'?'starter':'pro'
      if (fresh) {
        await db.query(`insert into public.tenants(id,name,slug,platform,status,is_active,plan_tier,plan_expires_at,plan)
          values ($1,$2,$3,'lms','active',true,$4,$5,$6)`,[tenant,plan.name,plan.slug,tenantTier,plan.expires,tier])
        await db.query(`insert into lms_owner_private.provisions
          (binding_id,tenant_id,company_id,reservation_id,subject,lms_subject) values ($1,$2,$3,$4,$5,$6)`,receipt)
      } else {
        const updated = await db.query(`update public.tenants set plan_tier=$2,plan_expires_at=$3,plan=$4
          where id=$1 and platform='lms' and is_active and status='active' and suspended_at is null
          and cancelled_at is null and owner_user_id is null returning id`,[tenant,tenantTier,plan.expires,tier])
        if (!updated.rows.length) throw Error('TENANT_CONFLICT')
      }
      const synced = await db.query(`insert into public.tenant_entitlements
        (tenant_id,tier,entitlements,max_active_users,status,expires_at,offer_version,plan_id,public_tier,plan_display_name,linked_tenant_id)
        values ($1,$2,$3::jsonb,$4,'active',$5,$9,$6,$7,$8,$1)
        on conflict(tenant_id) do update set tier=excluded.tier,entitlements=excluded.entitlements,
          max_active_users=excluded.max_active_users,expires_at=excluded.expires_at,
          plan_id=excluded.plan_id,public_tier=excluded.public_tier,plan_display_name=excluded.plan_display_name,
          linked_tenant_id=excluded.tenant_id,synced_at=now() where tenant_entitlements.status='active' and tenant_entitlements.offer_version=excluded.offer_version
        returning tenant_id`,[tenant,tier,JSON.stringify(plan.features),plan.quota,plan.expires,plan.plan,
          plan.tier,plan.tier==='basic'?'Basic':'Pro',plan.version])
      if (!synced.rows.length) throw Error('ENTITLEMENT_CONFLICT')
    })
    await verify()
    await subscription(billing,mapping,false)
    return binding
  })
}
