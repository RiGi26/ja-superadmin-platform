import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { loadStockModule } from './stock-self-payment-unit-harness.mjs'
const order = 'DK-WZ08-SUB-2026-1234ABCD-MON'
const env = { DUITKU_SANDBOX_MERCHANT_CODE: 'TEST', DUITKU_SANDBOX_API_KEY: 'synthetic', WEBZOKA_HUB_APP_URL: 'https://hub.webzoka.com' }
const sign = s => createHmac('sha256','synthetic').update(s).digest('hex')
const load = (fetch, config=env) => loadStockModule('stock-duitku.ts', {}, { process:{env:config},fetch }).duitkuSandbox()
const form = () => new URLSearchParams({ merchantCode:'TEST', amount:'149000', merchantOrderId:order,
  reference:'REF', paymentCode:'VA', resultCode:'00', publisherOrderId:'ABC',
  signature:sign('TEST149000'+order+'REFVA00ABC') })

test('Duitku closed without config and with mixed credentials',()=>{
  assert.throws(()=>load(null,{}))
  assert.throws(()=>load(null,{...env,DUITKU_PRODUCTION_API_KEY:'synthetic'}))
})
test('POP v2 signs the submitted Basic invoice and binds its sandbox redirect',async()=>{
  let url='https://app-sandbox.duitku.com/redirect_checkout?reference=REF'
  const api=load(async(endpoint,{headers,body,redirect})=>{
    assert.equal(endpoint,'https://api-sandbox.duitku.com/api/merchant/createInvoice')
    assert.equal(redirect,'error')
    assert.equal(JSON.parse(body).paymentAmount,149000)
    assert.equal(headers['x-duitku-signature'],sign('TEST'+headers['x-duitku-timestamp']+createHash('sha256').update(body).digest('hex')))
    return Response.json({merchantCode:'TEST',statusCode:'00',reference:'REF',paymentUrl:url})
  })
  assert.equal(await api.create(order,'test@example.invalid'),'REF')
  url+='&redirect=other'
  await assert.rejects(api.create(order,'test@example.invalid'),/DUITKU_CREATE/)
})
test('callback verifies all v2 fields and rejects duplicate values',()=>{
  const api=load()
  assert.equal(api.verify(form()).order,order)
  for(const field of form().keys()){
    const p=form()
    p.set(field,'wrong')
    assert.throws(()=>api.verify(p))
    const duplicate=form()
    duplicate.append(field,duplicate.get(field))
    assert.throws(()=>api.verify(duplicate))
  }
})
test('status binds order, amount and reference with explicit terminal codes',async()=>{
  const valid={merchantOrderId:order,amount:'149000',reference:'REF',statusCode:'00'}
  let data=valid
  const api=load(async(endpoint,{body})=>{
    assert.equal(endpoint,'https://sandbox.duitku.com/webapi/api/merchant/transactionStatus')
    assert.equal(JSON.parse(body).signature,sign('TEST'+order))
    return Response.json(data)
  })
  for(const statusCode of ['01','00','02']){
    data={...valid,statusCode}
    assert.equal(await api.status(order,'REF'),statusCode)
  }
  for(const change of [{amount:1},{reference:'OTHER'},{merchantOrderId:'OTHER'},{statusCode:'expired'}]){
    data={...valid,...change}
    await assert.rejects(api.status(order,'REF'),/DUITKU_MISMATCH/)
  }
})

test('signed POST waits for provider status and schedules delivery only on first transition',async()=>{
  const config={...env,STOCK_DUITKU_SANDBOX:'true'}
  const globals={process:{env:config}}
  let state='awaiting_payment', status='01', reads=0, deliveries=0
  const api=load(async()=>{
    reads++
    return Response.json({merchantOrderId:order,amount:'149000',reference:'REF',statusCode:status})
  })
  const deps={
    '@/lib/stock-duitku':{duitkuSandbox:()=>api},
    '@/lib/supabase/admin':{createAdminClient:()=>({rpc:async(name,args)=>{
      assert.equal(args.p_order,order.slice(3))
      if(name==='stock_dk_lookup')return {data:{merchant:'TEST',reference:'REF',status:state,id:'inv',tenant:'tenant'}}
      assert.equal(name,'stock_dk_apply')
      assert.equal(args.p_code,'00')
      state='paid'
      return {data:true}
    }})},
  }
  const reconcile=loadStockModule('stock-duitku-reconcile.ts',deps,globals)
  const route=loadStockModule('../app/api/billing/duitku/route.ts',{
    ...deps,'@/lib/stock-duitku-reconcile':reconcile,'next/server':{after:fn=>fn()},
    '@/lib/stock-paid-activation':{deliverStockPaidActivation:async(t,i)=>{
      assert.equal(t,'tenant')
      assert.equal(i,'inv')
      deliveries++
    }},
    '@/lib/stock-managed-sandbox':{managedSandboxEnabled:()=>true},
  },globals)
  const post=body=>route.POST(new Request('https://hub.webzoka.com/api/billing/duitku',{method:'POST',body}))
  const invalid=form()
  invalid.set('amount','1')
  assert.equal((await post(invalid)).status,400)
  assert.equal(reads,0)
  assert.equal((await post(form())).status,503)
  assert.equal(deliveries,0)
  status='00'
  assert.equal((await post(form())).status,200)
  assert.equal((await post(form())).status,200)
  assert.equal(reads,2)
  assert.equal(deliveries,1)
  config.STOCK_DUITKU_SANDBOX='false'
  assert.equal((await post(form())).status,404)
})
