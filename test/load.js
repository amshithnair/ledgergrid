import http from 'k6/http'
import exec from 'k6/execution'
import crypto from 'k6/crypto'
import {sleep,check} from 'k6'
import {Trend} from 'k6/metrics'
const latency=new Trend('completion_ms',true)
const crash=__ENV.PROFILE==='worker-crash'
const financial=crash||__ENV.PROFILE==='repayments'
if(!financial && __ENV.PROFILE!=='intake')throw Error('Unknown load profile')
export const options={summaryTrendStats:['avg','p(50)','p(95)','p(99)','max'],thresholds:{checks:['rate==1'],dropped_iterations:['count==0']},scenarios:{
 loans:crash?{executor:'per-vu-iterations',vus:4,iterations:30,maxDuration:'6m'}:financial?{executor:'constant-arrival-rate',rate:1,timeUnit:'1s',duration:'2m',preAllocatedVUs:8,maxVUs:15,gracefulStop:'70s'}:{executor:'ramping-arrival-rate',startRate:10,timeUnit:'1s',preAllocatedVUs:15,maxVUs:40,stages:[{target:10,duration:'15s'},{target:20,duration:'10s'}]}
}}
function id(s){return crypto.sha256(s,'hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5')}
export default function(){
 const seed=__ENV.SEED+'-'+exec.scenario.iterationInTest
 const steps=financial?[['LOAN_ACQUIRED',10000],['LOAN_APPROVED',0],['LOAN_FUNDED',10000],['REPAYMENT_POSTED',3500],['REPAYMENT_POSTED',6500]]:[['LOAN_ACQUIRED',100]]
 for(let n=0;n<steps.length;n++){
  if(!submit(seed,n,...steps[n]))return
 }
 if(financial){
  const headers={Authorization:'Bearer '+__ENV.WRITER_TOKEN}
  const path='http://api:8080/api/v1/loans/'+id('loan'+seed)
  const loan=http.get(path,{headers,tags:{name:'loan'}})
  check(loan,{'closed with zero balance':r=>r.status===200 && r.json().status==='CLOSED' && r.json().outstanding_minor===0})
  const journal=http.get(path+'/journal',{headers,tags:{name:'journal'}})
  check(journal,{'six balanced legs':r=>r.status===200 && r.json().length===6 && r.json().every(x=>x.balanced)})
 }
}
function submit(seed,n,event_type,amount_minor){
 const ref=financial?seed+'-'+n:seed
 const event_id=id('event'+ref)
 const url='http://api:8080/api/v1/events'
 const headers={'Content-Type':'application/json',Authorization:'Bearer '+__ENV.WRITER_TOKEN,'Idempotency-Key':event_id}
 const body=JSON.stringify({event_id,loan_id:id('loan'+seed),source:'load-'+__ENV.SEED,event_type,schema_version:1,currency:'INR',amount_minor,business_ref:ref,occurred_at:'2026-12-31T00:00:00Z'})
 const r=http.post(url,body,{headers})
 if(!check(r,{accepted:r=>r.status===202}))return
 for(let i=0;i<(crash?240:120);i++){
 sleep(0.5)
 const q=http.get(url+'/'+event_id,{headers,tags:{name:'event status'}})
 if(q.status!==200)break
 const data=q.json()
 if(data.status==='APPLIED'){
 latency.add(Date.parse(data.updated_at)-Date.parse(data.accepted_at))
 check(data,{applied:x=>x.status==='APPLIED'})
 return true
 }
 }
 check(false,{applied:x=>x})
}
