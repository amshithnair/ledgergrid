import http from 'k6/http'
import exec from 'k6/execution'
import crypto from 'k6/crypto'
import {sleep,check} from 'k6'
import {Trend} from 'k6/metrics'
const latency=new Trend('completion_ms',true)
export const options={summaryTrendStats:['avg','p(50)','p(95)','p(99)','max'],thresholds:{checks:['rate==1'],dropped_iterations:['count==0']},scenarios:{
 intake:{executor:'ramping-arrival-rate',startRate:10,timeUnit:'1s',preAllocatedVUs:15,maxVUs:40,stages:[{target:10,duration:'15s'},{target:20,duration:'10s'}]}
}}
function id(s){return crypto.sha256(s,'hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5')}
export default function(){
 const seed=__ENV.SEED+'-'+exec.scenario.iterationInTest
 const event_id=id('event'+seed)
 const url='http://api:8080/api/v1/events'
 const headers={'Content-Type':'application/json',Authorization:'Bearer '+__ENV.WRITER_TOKEN,'Idempotency-Key':event_id}
 const body=JSON.stringify({event_id,loan_id:id('loan'+seed),source:'load-'+__ENV.SEED,event_type:'LOAN_ACQUIRED',schema_version:1,currency:'INR',amount_minor:100,business_ref:seed,occurred_at:'2026-12-31T00:00:00Z'})
 const r=http.post(url,body,{headers})
 if(!check(r,{accepted:r=>r.status===202}))return
 for(let i=0;i<120;i++){
 sleep(0.5)
 const q=http.get(url+'/'+event_id,{headers,tags:{name:'event status'}})
 if(q.status!==200)break
 const data=q.json()
 if(data.status==='APPLIED'){
 latency.add(Date.parse(data.updated_at)-Date.parse(data.accepted_at))
 check(data,{applied:x=>x.status==='APPLIED'})
 return
 }
 }
 check(false,{applied:x=>x})
}
