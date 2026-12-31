import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
const env=Object.fromEntries(readFileSync('.env','utf8').trim().split(/\r?\n/).map(x=>x.split('=')))
const contract=JSON.parse(readFileSync('api/openapi.yaml','utf8'))
const seed=process.argv.slice(2).find(x=>!x.startsWith('--'))||randomUUID()
const id=x=>createHash('sha256').update(seed+x).digest('hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5')
const loan_id=id('loan'),source='lab-'+loan_id
console.log({seed,loan_id})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function validateSchema(schema,value,location){
 if(schema.$ref)return validateSchema(schemaRef(schema.$ref),value,location)
 const types=Array.isArray(schema.type)?schema.type:schema.type?[schema.type]:[]
 const matches=type=>type==='null'?value===null:type==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):type==='array'?Array.isArray(value):type==='integer'?typeof value==='number'&&Number.isInteger(value):type==='number'?typeof value==='number':type==='boolean'?typeof value==='boolean':typeof value==='string'
 assert(types.length===0||types.some(matches),`${location} has an invalid type`)
 if(schema.enum)assert(schema.enum.includes(value),`${location} is not in its enum`)
 if(typeof value==='string'){
  if(schema.format==='uuid')assert.match(value,uuid,location)
  if(schema.format==='date-time')assert(Number.isFinite(Date.parse(value)),location)
  if(schema.pattern)assert.match(value,new RegExp(schema.pattern),location)
  const length=[...value].length
  assert(length>=(schema.minLength??0)&&length<=(schema.maxLength??Infinity),location)
 }
 if(typeof value==='number'){
  assert(value>=(schema.minimum??-Infinity)&&value<=(schema.maximum??Infinity),location)
  if(schema.format==='int64')assert(Number.isSafeInteger(value),location+' loses integer precision')
 }
 if(Object.hasOwn(schema,'const'))assert.equal(value,schema.const,`${location} has an unexpected constant`)
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  for(const key of schema.required||[])assert(Object.hasOwn(value,key),`${location}.${key} is required`)
  if(schema.additionalProperties===false)for(const key of Object.keys(value))assert(Object.hasOwn(schema.properties||{},key),`${location}.${key} is not allowed`)
  for(const [key,child] of Object.entries(schema.properties||{}))if(Object.hasOwn(value,key))validateSchema(child,value[key],`${location}.${key}`)
 }
 if(Array.isArray(value)){
  if(schema.minItems!==undefined)assert(value.length>=schema.minItems,location)
  if(schema.maxItems!==undefined)assert(value.length<=schema.maxItems,`${location} exceeds maxItems`)
  for(let index=0;index<value.length;index++)validateSchema(schema.items||{},value[index],`${location}[${index}]`)
 }
}
function schemaRef(ref){
 assert(ref.startsWith('#/'),'external response schema references are not supported')
 return ref.slice(2).split('/').map(x=>x.replaceAll('~1','/').replaceAll('~0','~')).reduce((value,key)=>value?.[key],contract)
}
function responseSchema(method,path,status){
 const route='/api/v1/'+path.split('?')[0]
 const segments=route.split('/')
 const entry=Object.entries(contract.paths).find(([template])=>{
  const parts=template.split('/')
  return parts.length===segments.length&&parts.every((part,index)=>part.startsWith('{')&&part.endsWith('}')||part===segments[index])
 })
 assert(entry,`no OpenAPI path for ${method} ${route}`)
 const response=entry[1][method.toLowerCase()].responses[String(status)]
 assert(response,`no OpenAPI response ${status} for ${method} ${route}`)
 const resolved=response.$ref?schemaRef(response.$ref):response
 return resolved.content?.['application/json']?.schema
}
async function api(path,body,code=body?202:200,role='WRITER'){
 const port=process.argv.includes('--kind')?18081:18080
 const r=await fetch('http://127.0.0.1:'+port+'/api/v1/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),redirect:'error',headers:{Authorization:'Bearer '+env[role+'_TOKEN'],'Content-Type':'application/json','Idempotency-Key':body?.event_id||'none'}})
 const data=await r.json()
 assert.equal(r.status,code,JSON.stringify(data))
 const requestID=r.headers.get('x-request-id')||''
 assert.match(requestID,uuid)
 if(code>=400)assert.equal(data.request_id,requestID)
 validateSchema(responseSchema(body?'post':'get',path,code),data,path)
 return data
}
function event(n,event_type,business_ref,amount_minor){
 return {event_id:id(String(n)),loan_id,source,event_type,business_ref,amount_minor,currency:'INR',occurred_at:'2026-12-31T06:00:00Z',schema_version:1}
}
async function wait(e,want){
 for(let i=0;i<300;i++){
 const s=await api('events/'+e.event_id)
 if(!['ACCEPTED','RETRY'].includes(s.status)){assert.equal(s.status,want,JSON.stringify(s));return s.reason}
 await new Promise(r=>setTimeout(r,150))
 }
 throw Error('timeout '+e.event_id)
}
async function send(e,want='APPLIED'){
 await api('events',e)
 return wait(e,want)
}
const events=JSON.parse(readFileSync('test/fixtures/lifecycle.json')).map((x,i)=>event(i,...x))
for(const e of events)await send(e)
await api('events',events[2])
await api('events',{...events[2],amount_minor:99},409)
const expected=JSON.parse(readFileSync('test/fixtures/expected.json')).map(x=>({...x,loan_id}))
async function reconcile(label,records,categories){
 const batch_id=id(label)
 await api('reconciliation/batches',{batch_id,source,records},202,'OPERATOR')
 const {run_id}=await api('reconciliation/runs',{batch_id},202,'OPERATOR')
 const run=await api('reconciliation/runs/'+run_id)
 assert.deepEqual(run.exceptions.map(x=>x.category).sort(),categories.sort())
 console.log({label,matched:run.matched,categories})
}
await reconcile('clean',expected,[])
await Promise.all([1,2,3].map(async()=>{
 const {run_id}=await api('reconciliation/runs',{batch_id:id('clean')},202,'OPERATOR')
 assert.equal((await api('reconciliation/runs/'+run_id)).matched,3)
}))
await reconcile('exceptions',[{...expected[0],amount_minor:99},{...expected[1],currency:'USD'},{...expected[2],external_ref:'absent'}],['MISSING','UNEXPECTED','CURRENCY','AMOUNT'])

await send(event(6,'REPAYMENT_POSTED','first',40),'DUPLICATE')
assert.equal(await send(event(7,'REPAYMENT_POSTED','first',41),'REJECTED'),'REFERENCE_CONFLICT')
await reconcile('after-conflicts',expected,['CONFLICT','DUPLICATE'])
await api('events/'+events[0].event_id+'/replay',{reason:'test'},403)
await api('events/'+events[0].event_id+'/replay',{reason:'test'},409,'OPERATOR')
const loan=await api('loans/'+loan_id)
assert.equal(loan.status,'CLOSED')
assert.equal(loan.outstanding_minor,0)
const legs=await api('loans/'+loan_id+'/journal')
assert.equal(legs.length,6)
assert(legs.every(x=>x.balanced))
const audit=await api('audit/verify')
assert(audit.valid)
console.log({status:loan.status,legs:legs.length,audit})
if(process.argv.includes('--reconciliation-reference')){
 const other=id('shared-reference-loan'), scope='lab-'+other
 for(const [n,e] of events.slice(0,4).entries()){
  await send({...e,loan_id:other,source:scope,event_id:id('shared-reference-'+n),business_ref:n===3?'fund':e.business_ref})
 }
 const batch_id=id('shared-reference-batch')
 await api('reconciliation/batches',{batch_id,source:scope,records:[{...expected[0],loan_id:other}]},202,'OPERATOR')
 const {run_id}=await api('reconciliation/runs',{batch_id},202,'OPERATOR')
 const run=await api('reconciliation/runs/'+run_id)
 assert.equal(run.matched,1)
 assert.deepEqual(run.exceptions.map(x=>x.category),['UNEXPECTED'])
 console.log('Shared reference across event types reconciled correctly')
}
if(process.argv.includes('--recovery')){
 const second=id('recovery')
 const early={...event(8,'LOAN_FUNDED','early',100),loan_id:second}
 await send(early,'DLQ')
 for(const [n,e] of events.slice(0,2).entries())await send({...e,loan_id:second,event_id:id('setup'+n)})
 await api('events/'+early.event_id+'/replay',{reason:'predecessors applied'},202,'OPERATOR')
 await wait(early,'APPLIED')
 assert.equal((await api('loans/'+second+'/journal')).length,2)
 console.log('DLQ replay applied once')
}


