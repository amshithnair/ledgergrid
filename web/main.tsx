import React,{useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import './style.css'

type Row=Record<string,any>
const tabs=['Overview','Events','Loans','Reconciliation','Audit','Failure lab']
const paths=['overview','events','loans','reconciliation/runs','audit']
const cols=[
 [],['status','event_type','business_ref','attempts','reason','accepted_at'],
 ['status','currency','principal_minor','outstanding_minor','version','loan_id'],
 ['as_of','matched','exceptions','batch_id'],['seq','action','actor','at','event_id']
]
function Console(){
 const [token,auth]=useState(''),[tab,choose]=useState(0),[data,set]=useState<Row[]>([]),[err,error]=useState(''),[detail,show]=useState<Row>(),[tick,refresh]=useState(0)
 const [cursor,page]=useState(''),[filter,query]=useState('')
 const [updatedAt,updated]=useState(''),[loading,busy]=useState(false),[autoRefresh,auto]=useState(false)
 async function api(path:string,body?:Row){
 const r=await fetch('/api/v1/'+path,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},method:body?'POST':'GET',body:JSON.stringify(body)})
 if(!r.ok)throw Error(r.status===401?'Check your local token':r.status===403?'Operator token required':'Request failed · '+r.status)
 // Preserve integer lexemes before conversion to JS numbers.
 return JSON.parse(await r.text(),((_:string,v:any,c?:{source?:string})=>typeof v==='number'&&Number.isInteger(v)&&!Number.isSafeInteger(v)?c?.source:v) as any)
 }
 useEffect(()=>{
 let live=true
 if(token&&tab!==5){busy(true);api(paths[tab]+'?cursor='+cursor).then(x=>{if(live){set(tab?x:[x]);updated(new Date().toLocaleTimeString());error('')}}).catch(e=>{if(live)error(e.message)}).finally(()=>{if(live)busy(false)})}
 return ()=>{live=false}
 },[token,tab,tick,cursor])
 useEffect(()=>{if(!token||!autoRefresh)return;const timer=window.setInterval(()=>refresh(x=>x+1),15000);return()=>window.clearInterval(timer)},[token,autoRefresh])
 const act=(f:()=>Promise<any>)=>{error('');f().then(show).catch(e=>error(e.message))}
 function inspect(x:Row){
 act(async()=>tab===1?{event:x,journal:await api('loans/'+x.loan_id+'/journal'),audit:await api('audit?event_id='+x.event_id)}:tab===2?{loan:x,journal:await api('loans/'+x.loan_id+'/journal')}:x)
 }
 const s=data[0]
 const items=data.filter(x=>JSON.stringify(x).toLowerCase().includes(filter.toLowerCase()))
 const nav=(i:number)=>{choose(i);query('');page('');set([]);show(undefined)}
 return <>
 <header className="flex items-center justify-between p-4 sm:px-10"><div className="flex items-center gap-3"><svg width="27" height="27" viewBox="0 0 27 27" fill="var(--accent)"><path d="M1 1h11v11H1zM15 1h11v11H15zM1 15h11v11H1zM15 20h11v6H15z"/></svg><b className="tracking-wider">LEDGERGRID</b><small>Synthetic lab</small></div><div className="flex gap-2"><button onClick={()=>document.documentElement.classList.toggle('dark')}>Theme</button>{token&&<button onClick={()=>{auth('');nav(0);error('')}}>Lock</button>}</div></header>
 <main className="max-w-7xl mx-auto px-4 sm:px-9 py-9">
 {!token?<section className="max-w-md mx-auto p-8 mt-20"><small>Local environment</small><h1>Operations console</h1><p className="my-4">Enter a viewer, writer or operator token from your local .env file.</p><form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();auth(String(new FormData(e.currentTarget).get('key')).trim())}}><input required name="key" aria-label="Local token" type="password" autoComplete="off"/><button className="active">Unlock</button></form></section>:<>
 <nav className="flex flex-wrap gap-2">{tabs.map((x,i)=><button key={x} className={i===tab?'active':''} onClick={()=>nav(i)}>{x}</button>)}</nav>
 <div className="flex flex-wrap items-center gap-3 my-7"><h1 className="mr-auto">{tabs[tab]}</h1>{tab===4&&<button onClick={()=>act(()=>api('audit/verify'))}>Verify chain</button>}{tab!==0&&tab!==5&&<input aria-label="Filter current page" placeholder="Filter current page" value={filter} onChange={e=>query(e.target.value)}/>}{tab!==5&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={autoRefresh} onChange={e=>auto(e.target.checked)}/>Auto refresh</label>}<button onClick={()=>refresh(x=>x+1)} disabled={loading}>Refresh</button></div>
 {tab!==5&&<p className="status-line mb-4" role="status">{loading?'Updating…':updatedAt?'Updated '+updatedAt:'Waiting for data'} · {autoRefresh?'Refreshes every 15 seconds':'Manual refresh'}</p>}
 {tab===5&&<section className="p-6 overflow-auto"><small>Recorded local experiments · 31 Dec 2026</small><h2 className="text-xl my-3">Service interruptions</h2><table className="w-full"><thead><tr><th>Service</th><th>Stopped</th><th>Applied</th><th>After start returned</th></tr></thead><tbody>{[["Worker","60.008 s",10,"642 ms"],["Kafka","5.011 s",1,"16,241 ms"],["PostgreSQL","8.096 s",1,"3,939 ms"]].map(row=><tr key={row[0]}>{row.map(x=><td key={x}>{x}</td>)}</tr>)}</tbody></table><p className="my-4">Single trials with synthetic acquisitions. Measurements exclude the restart command duration. The database outage returned HTTP 503 before retry.</p><small>k6 · core-1231-a · 25 second profile</small><p className="my-2">299 acquisitions · 11.74/s overall · p50 75 ms · p95 123 ms · p99 129 ms</p><p>Source files in docs/experiments include the seeds, test conditions and limitations.</p></section>}
 {err&&<p role="alert" className="mb-4">{err}</p>}
 {!tab&&s?<div className="grid grid-cols-2 md:grid-cols-3 gap-4">{Object.entries({'Accepted':s.accepted,'Completed in 60s':s.due?(100*s.on_time/s.due).toFixed(1)+'%':'—','P95 seconds':s.p95_seconds?.toFixed(3)??'—','Pending':s.pending,'Oldest pending · s':s.oldest_pending_seconds.toFixed(1),'Unpublished':s.outbox_pending,'Retrying':s.retrying,'Dead letters':s.dead_letters,'Batch exceptions':s.discrepancies}).map(([k,v])=><article key={k} className="p-5"><small>{k}</small><div className="text-3xl mt-5 font-semibold tabular-nums">{v}</div></article>)}<p className="col-span-full">All local sources · {s.due} non-rejected commands past deadline · latest run per batch</p></div>:null}
 {!!tab&&tab!==5&&<section className="overflow-auto"><table className="w-full"><thead><tr><th>Detail</th>{cols[tab].map(k=><th key={k}>{k.replaceAll('_',' ')}</th>)}</tr></thead><tbody>{items.map((x,i)=><tr key={i}><td><button onClick={()=>inspect(x)}>Inspect</button></td>{cols[tab].map(k=><td key={k}>{k==='exceptions'?x.exceptions.length:(x.body??x)[k]??'—'}</td>)}</tr>)}</tbody></table>{!items.length&&<p className="p-5">No rows to display</p>}</section>}
 {!!tab&&tab!==5&&<div className="flex gap-2 mt-3">{cursor&&<button onClick={()=>page('')}>First page</button>}{data.length===100&&<button onClick={()=>page(data[99][['','event_id','loan_id','run_id','seq'][tab]])}>Next page</button>}</div>}
 {detail&&<dialog open aria-label="Record detail" className="fixed inset-0 m-auto max-w-3xl w-11/12 max-h-[80vh] overflow-auto p-6 shadow-2xl text-inherit"><button className="float-right" onClick={()=>show(undefined)}>Close</button><strong>Record detail</strong>
 {detail.event?.status==='DLQ'&&<button onClick={()=>{const reason=prompt('Operator replay reason');if(reason&&confirm('Replay this event with the same identity?'))act(()=>api('events/'+detail.event.event_id+'/replay',{reason}))}}>Request replay</button>}
 <pre className="mt-6">{JSON.stringify(detail,null,2)}</pre></dialog>}
 </>}
 </main></>
}
createRoot(document.getElementById('root')!).render(<Console/>)

