import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadStockModule } from './stock-self-payment-unit-harness.mjs'
import { loadHubUi } from './hub-ui-test-harness.mjs'

const id=n=>`95000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const actor={subject:id(1),session:id(2),customer:true,until:new Date(Date.now()+25000).toISOString()}
const workspace={companyId:id(3),companyName:'Operator Bakery',instanceId:id(4),membershipId:id(5),coreSubject:actor.subject,role:'produksi'}
const member={id:workspace.membershipId,company_id:workspace.companyId,core_auth_user_id:actor.subject,role:'member',status:'active'}
function harness(options={}) {
  const calls=[]
  let observations=0
  const api=loadStockModule('./stock-operator-workspaces.ts',{
    '@/lib/stock-operator-protocol':{STOCK_OPERATOR_INVITATION_ENABLED:false},
    '@/lib/stock-membership-protocol':{STOCK_MEMBERSHIP_RUNTIME_ENABLED:options.enabled??true},
    '@/lib/supabase/server':{createClient:async()=>({rpc(name,args){
      assert.equal(name,'core_stock_operator_workspaces');assert.equal(args,undefined);calls.push('read')
      return {async abortSignal(){return {data:options.rows??[workspace],error:options.error}}}
    },from(table){
      assert.equal(table,'company_memberships')
      const filters={}
      return {
        select(fields){assert.equal(fields,'id,company_id,core_auth_user_id,role,status');return this},
        eq(field,value){filters[field]=value;return this},
        limit(n){assert.equal(n,21);return this},
        async abortSignal(){
          assert.deepEqual(filters,{core_auth_user_id:actor.subject,role:'member',status:'active'})
          calls.push('registry')
          return {data:options.registry??[member],error:options.registryError}
        },
      }
    }})},
    '@/lib/core-registry-native':{verifyNativeCoreSession:async()=>{
      calls.push('native');return {...actor,...(++observations>1?options.current:options.actor)}
    }},
  })
  return {api,calls}
}

const read=async h=>JSON.parse(JSON.stringify(await h.api.readStockOperatorWorkspaces()))

test('operator discovery stays closed without side effects and requires the same live native customer after reading',async()=>{
  const closed=harness({enabled:false})
  assert.deepEqual(await read(closed),{status:'closed',workspaces:[]})
  assert.deepEqual(closed.calls,[])
  for(const options of [{actor:{customer:false}},{actor:{until:'2000-01-01T00:00:00Z'}},
    {current:{subject:id(90)}},{current:{session:id(91)}},{current:{customer:false}},
    {current:{until:'2000-01-01T00:00:00Z'}},{error:{message:'unavailable'}},
    {rows:[{...workspace,coreSubject:id(99)}]},{rows:[workspace,workspace]},
    {rows:[{...workspace,amount:359000}]},{rows:[{...workspace,role:'owner'}]}]) {
    const h=harness(options)
    assert.deepEqual(await read(h),{status:'unavailable',workspaces:[]})
  }
  const h=harness()
  assert.deepEqual(await read(h),{status:'ready',workspaces:[workspace]})
  assert.deepEqual(h.calls,['native','read','registry','native'])
})

test('employee entry needs the same active member ID and company even for an operational admin',async()=>{
  const own={...workspace,role:'admin',companyId:id(15),membershipId:id(16)}
  const employee={...workspace,role:'admin'}
  assert.deepEqual(await read(harness({rows:[own,employee]})),{status:'ready',workspaces:[employee]})
  for (const registry of [[],[{...member,id:id(20)}],[{...member,company_id:id(21)}]]) {
    assert.deepEqual(await read(harness({rows:[employee],registry})),{status:'ready',workspaces:[]})
  }
  for (const registry of [[{...member,role:'owner'}],[{...member,status:'revoked'}],
    [{...member,core_auth_user_id:id(22)}],[member,member]]) {
    assert.deepEqual(await read(harness({registry})),{status:'unavailable',workspaces:[]})
  }
  assert.equal((await read(harness({registryError:{message:'closed'}}))).status,'unavailable')
})

test('Owner account never fetches operator data on any view',async()=>{
  let reads=0
  const {default:Page}=loadHubUi('app/hub/account/page.tsx',{
    '@/lib/hub-read-account':{readHubAccountPageData:async()=>({
      account:{name:'Operator',email:'operator@example.test',accessReady:true,workspace:{status:'empty'}},
      billing:{status:'unavailable',workspaces:[]},lms:null,
    })},
    '@/lib/stock-self-payment':{readStockBillingAccount:async()=>({status:'unavailable',workspaces:[]})},
    '@/lib/stock-operator-workspaces':{readStockOperatorWorkspaces:async()=>{reads++;return {status:'ready',workspaces:[workspace]}}},
    '../account/actions':{logoutHubAccount(){}},
  })
  for(const view of ['billing','support'])await Page({searchParams:Promise.resolve({view})})
  assert.equal(reads,0)
  const home=renderToStaticMarkup(await Page({searchParams:Promise.resolve({view:'home'})}))
  assert.doesNotMatch(home,/Operator Bakery|Undangan tim|Pilih usaha/)
  const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({view:'systems'})}))
  assert.equal(reads,0)
  assert.doesNotMatch(html,/Operator Bakery|Tim Stock|Pilih usaha/)
})
