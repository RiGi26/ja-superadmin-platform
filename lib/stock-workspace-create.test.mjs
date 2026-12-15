import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadStockModule, stockPolicyFixture } from './stock-self-payment-unit-harness.mjs'

const realm='https://hxhusfkrlafxdnyasmsu.supabase.co'
const retainedRealm='https://mcvekinhgcqygfddyifs.supabase.co'
const retainedRuntime={CODESPACE_NAME:'webzoka-wz02-dev-uat-qwrrq4r6xwq2xvvp',WEBZOKA_HUB_APP_URL:'http://localhost:3000'}
const id=n=>`6b000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const input={commandId:id(1),companyName:'New Workspace'}
const actor={subject:id(2),session:id(3),customer:true,until:new Date(Date.now()+25000).toISOString()}
const workspace={version:2,status:'reserved',...input,companyId:id(4),instanceId:id(5),
  receipt:{companyId:id(4),eventId:id(6),eventHash:'a'.repeat(64),revision:0},accessGranted:false}
function harness(options={}) {
  const calls=[];let observations=0
  const rpc=(name,args)=>{
    calls.push({name,args})
    return {async abortSignal(){
      if(options.lost)throw Error('lost response')
      if(name==='hub_google_session_is_live') return {data:options.googleLive,error:options.googleError}
      if(name==='wz05_read_stock_catalog') return {
        data:Object.hasOwn(options,'catalog')?options.catalog:[{id:id(10)}],error:options.catalogError,
      }
      return {data:{...workspace,...options.workspace},error:options.error}
    }}
  }
  const api=loadStockModule('./stock-workspace-create.ts',{
    '@/lib/stock-managed-customer': { verifyManagedStockCustomer: async () => actor },
    '@/lib/stock-purchase-policy':stockPolicyFixture,
    '@/lib/e1-realm':{CORE_E1_ORIGIN:options.coreOrigin??realm},
    '@/lib/supabase/server':{createClient:async()=>({rpc})},
    '@/lib/core-registry-native':{verifyNativeCoreSession:async()=>{calls.push('auth');return options.actors?.[observations++]??actor}},
    '@/lib/supabase/admin':{createAdminClient:()=>{
      if(options.realm===retainedRealm&&!options.allowAdmin)throw Error('Fresh checkout must never use an admin client')
      return {rpc}
    }},
  },{process:{env:{NEXT_PUBLIC_SUPABASE_URL:options.realm??realm,...options.env}}})
  // Explicit negative control retains the disabled branch in the Gate B source.
  if(options.enabled!==undefined)api.STOCK_WORKSPACE_CREATION_ENABLED=options.enabled
  return {api,calls,run:value=>api.createStockWorkspace(value??input)}
}
test('managed Google workspace uses the gated Owner RPC without WZ05',async()=>{
  const h = harness({ realm: retainedRealm, coreOrigin: retainedRealm, allowAdmin: true, env: {
    HUB_GOOGLE_PUBLIC_ENABLED: 'true', WEBZOKA_HUB_APP_URL: 'https://hub.webzoka.com',
    STOCK_MANAGED_SANDBOX_ENABLED: 'true', BILLING_SANDBOX_UAT_ENABLED: 'true',
    MIDTRANS_SERVER_KEY_SANDBOX: 'synthetic-api', MIDTRANS_SIGNATURE_SECRET_SANDBOX: 'synthetic-sign', BILLING_SYNC_SECRET: 's'.repeat(32),
  } })
  assert.equal((await h.run()).status, 'reserved')
  assert.deepEqual(h.calls.filter(c => c.name).map(c => c.name), ['core_v2_stock_workspace_create'])
})
test('workspace creation stays source-closed with no identity or DB effects',async()=>{
  for(const options of [{enabled:false},{realm:'https://foreign.invalid'}]) {
    const h=harness(options);assert.equal((await h.run()).status,'closed');assert.equal(h.calls.length,0)
  }
})
test('browser cannot supply existing Company, identity, role, tenant, malformed name or idempotency key',async()=>{
  for(const value of [
    {...input,companyId:id(9)},{...input,role:'owner'},{...input,tenantId:id(9)},
    {...input,subject:id(9)},{...input,companyName:'a\nname'},{...input,commandId:'00000000-0000-0000-0000-000000000000'},
  ]) {
    const h=harness();assert.equal((await h.run(value)).status,'denied');assert.equal(h.calls.length,0)
  }
})
test('fresh native customer creates reservation only; no caller-supplied identity or access grant',async()=>{
  const h=harness();assert.equal((await h.run()).status,'reserved')
  assert.deepEqual(h.calls.filter(call=>typeof call==='object').map(call=>call.name),['core_stock_workspace_create'])
  const mutation=h.calls[1]
  assert.equal(mutation.args.p_actor,actor.subject);assert.equal(mutation.args.p_session,actor.session)
  assert.equal(mutation.args.p_command,input.commandId);assert.equal(mutation.args.p_company_name,input.companyName)
  assert.equal(h.calls.at(-1),'auth')
})

test('retained DEV uses only the customer session and requires the pinned private runtime',async()=>{
  for(const env of [{},{...retainedRuntime,CODESPACE_NAME:'other'},{...retainedRuntime,WEBZOKA_HUB_APP_URL:realm}]) {
    const closed=harness({realm:retainedRealm,env})
    assert.equal((await closed.run()).status,'closed')
    assert.deepEqual(closed.calls,[])
  }
  const h=harness({realm:retainedRealm,env:retainedRuntime})
  assert.equal((await h.run()).status,'reserved')
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)),['auth',{
    name:'wz05_create_stock_workspace',args:{p_command:input.commandId,p_company_name:input.companyName},
  },'auth'])
})
test('lost results, foreign receipt, changed session and expired observations remain unconfirmed',async()=>{
  for(const options of [
    {lost:true},{error:{code:'42501'}},{workspace:{accessGranted:true}},
    {workspace:{commandId:id(99)}},{workspace:{receipt:{...workspace.receipt,companyId:id(99)}}},
    {actors:[actor,{...actor,session:id(99)}]},{actors:[actor,{...actor,until:new Date(0).toISOString()}]},
  ]) {
    const h=harness(options);assert.equal((await h.run()).status,'unconfirmed')
    assert.equal(h.calls.filter(call=>typeof call==='object').length,1)
    assert.equal(h.calls.find(call=>typeof call==='object').args.p_command,input.commandId)
  }
  for(const observation of [{...actor,customer:false},{...actor,until:new Date(0).toISOString()}]) {
    const h=harness({actors:[observation]});assert.equal((await h.run()).status,'denied')
    assert.equal(h.calls.filter(call=>typeof call==='object').length,0)
  }
})

const hosted = {realm:retainedRealm,coreOrigin:retainedRealm,env:{HUB_GOOGLE_PUBLIC_ENABLED:'true'}}
test('hosted Google uses the current customer session and the scoped first Company writer', async () => {
  const h = harness({...hosted, googleLive:true})
  assert.equal((await h.run()).status,'reserved')
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), ['auth',
    {name:'hub_google_session_is_live'}, {name:'wz05_read_stock_catalog'}, 'auth',
    {name:'wz05_create_stock_workspace',args:{p_command:input.commandId,p_company_name:input.companyName}}, 'auth'])
})

test('an existing owner or a second command cannot fall back to the managed writer', async () => {
  for (const message of ['WZ05_WORKSPACE_EXISTING_AUTHORITY','WZ05_WORKSPACE_REPLAY_CONFLICT','WZ05_WORKSPACE_DENIED']) {
    const h = harness({...hosted, googleLive:true, error:{code:'P0001',message}})
    assert.equal((await h.run()).status,'denied')
    assert.deepEqual(h.calls.filter(call => typeof call==='object').map(call => call.name),
      ['hub_google_session_is_live','wz05_read_stock_catalog','wz05_create_stock_workspace'])
  }
})

test('hosted password sessions keep their existing writer and changed or unverified sessions do not write', async () => {
  const password = harness({...hosted, googleLive:false, allowAdmin:true})
  assert.equal((await password.run()).status,'reserved')
  assert.equal(password.calls.find(call => call.name==='core_stock_workspace_create')?.args.p_actor,actor.subject)
  for (const options of [
    {...hosted,googleLive:true,actors:[actor,{...actor,session:id(77)}],status:'denied',
      calls:['hub_google_session_is_live','wz05_read_stock_catalog']},
    {...hosted,googleLive:true,catalogError:{code:'PGRST202'},status:'unconfirmed',
      calls:['hub_google_session_is_live','wz05_read_stock_catalog']},
    {...hosted,googleError:{code:'PGRST202'},status:'unconfirmed',calls:['hub_google_session_is_live']},
  ]) {
    const h = harness(options)
    assert.equal((await h.run()).status,options.status)
    assert.deepEqual(h.calls.filter(call => typeof call==='object').map(call => call.name),options.calls)
  }
})

test('hosted Google without Sandbox admission cannot reach the WZ05 writer', async () => {
  const h = harness({...hosted,googleLive:true,catalog:null,allowAdmin:true})
  await h.run()
  assert.deepEqual(h.calls.filter(call => typeof call==='object').map(call => call.name),
    ['hub_google_session_is_live','wz05_read_stock_catalog','core_stock_workspace_create'])
})
