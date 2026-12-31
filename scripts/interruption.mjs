import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
const service=process.argv[2]
assert(['worker','kafka','db'].includes(service))
assert(['desktop-linux','default'].includes(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim()))
assert(!process.env.DOCKER_HOST&&!process.env.DOCKER_CONTEXT)
const compose=(...args)=>execFileSync('docker',['compose','-p','ledgergrid-lab','-f','compose.yaml',...args],{encoding:'utf8'}).trim()
const cid=compose('ps','-q',service)
assert(cid)
const name=execFileSync('docker',['inspect','--format','{{.Name}}',cid],{encoding:'utf8'}).trim()
assert.equal(name,'/ledgergrid-lab-'+service+'-1')
const key=readFileSync('.env','utf8').match(/^WRITER_TOKEN=(.+)$/m)[1].trim()
const base='http://127.0.0.1:18080/api/v1/'
const headers={Authorization:'Bearer '+key,'Content-Type':'application/json'}
const seed=randomUUID()
const events=Array.from({length:service==='worker'?10:1},(_,i)=>({event_id:randomUUID(),loan_id:randomUUID(),source:'fault-'+seed,event_type:'LOAN_ACQUIRED',business_ref:'orig-'+i,amount_minor:100,currency:'INR',schema_version:1,occurred_at:'2026-12-31T00:00:00Z'}))
const send=e=>fetch(base+'events',{method:'POST',headers:{...headers,'Idempotency-Key':e.event_id},body:JSON.stringify(e),signal:AbortSignal.timeout(10000)})
const status=async e=>(await (await fetch(base+'events/'+e.event_id,{headers})).json()).status
console.log({service,seed})
let started
try{
 compose('stop','-t','10',service)
 started=performance.now()
 for(const e of events)assert.equal((await send(e)).status,service==='db'?503:202)
 if(service!=='db')for(const e of events)assert.equal(await status(e),'ACCEPTED')
 await sleep(Math.max(0,(service==='worker'?60000:5000)-(performance.now()-started)))
}finally{
 console.log('observed stopped ms',performance.now()-started)
 compose('start',service)
}
const resumed=performance.now()
for(let attempt=0;attempt<180;attempt++){
 if(service==='db'&&(await send(events[0])).status!==202){await sleep(1000);continue}
 const states=await Promise.all(events.map(status))
 if(states.every(x=>x==='APPLIED')){
 console.log({applied:events.length,msAfterStartReturned:Math.round(performance.now()-resumed)})
 process.exit(0)
 }
 await sleep(500)
}
throw Error('recovery timeout')
