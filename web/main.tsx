/// <reference types="vite/client" />
import React,{useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import './style.css'
import {Landing} from './Landing'

type Row=Record<string,any>
type Account={username:string,role:'OPERATOR'|'VIEWER'}
const sessionMode=import.meta.env.VITE_SESSION_AUTH==='1'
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
 const [account,setAccount]=useState<Account>(),[checking,setChecking]=useState(sessionMode)
 const [loginError,setLoginError]=useState(''),[busy,setBusy]=useState(false)
 const unlocked=sessionMode?Boolean(account):Boolean(token)
 useEffect(()=>{
  if(!sessionMode)return
  let live=true
  fetch('/auth/session').then(async r=>{
   if(r.ok&&live)setAccount(await r.json())
   else if(r.status!==401&&live)setLoginError('Unable to check your session.')
  }).catch(()=>{if(live)setLoginError('Unable to reach Ledgergrid.')})
    .finally(()=>{if(live)setChecking(false)})
  return ()=>{live=false}
 },[])
 async function sessionAction(path:string,body?:{username:string,password:string}){
  const r=await fetch('/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const result=await r.json()
  if(!r.ok)throw Error(result.message||'Request failed. Try again.')
  return result
 }
 async function login(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault()
  const form=new FormData(e.currentTarget)
  setBusy(true)
  setLoginError('')
  try{setAccount(await sessionAction('login',{username:String(form.get('username')).trim(),password:String(form.get('password'))}))}
  catch(e){setLoginError(e instanceof Error?e.message:'Unable to sign in.')}
  finally{setBusy(false)}
 }
 async function logout(){
  setBusy(true)
  try{
   if(sessionMode)await sessionAction('logout')
   auth('');setAccount(undefined);nav(0);error('')
  }catch{error('Could not sign out. Try again.')}
  finally{setBusy(false)}
 }
 async function api(path:string,body?:Row){
 const headers:Record<string,string>={'Content-Type':'application/json'}
 if(!sessionMode)headers.Authorization='Bearer '+token
 const r=await fetch('/api/v1/'+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)})
 if(r.status===401&&sessionMode){setAccount(undefined);nav(0);setLoginError('Your session ended. Sign in again.')}
 if(!r.ok)throw Error(r.status===401?'Sign-in required':r.status===403?'Operator access required':'Request failed · '+r.status)
 // Preserve integer lexemes before conversion to JS numbers.
 return JSON.parse(await r.text(),((_:string,v:any,c?:{source?:string})=>typeof v==='number'&&Number.isInteger(v)&&!Number.isSafeInteger(v)?c?.source:v) as any)
 }
 useEffect(()=>{
 let live=true
 if(unlocked&&tab!==5)api(paths[tab]+'?cursor='+cursor).then(x=>{if(live){set(tab?x:[x]);error('')}}).catch(e=>{if(live)error(e.message)})
 return ()=>{live=false}
 },[unlocked,token,tab,tick,cursor])
 const act=(f:()=>Promise<any>)=>{error('');f().then(show).catch(e=>error(e.message))}
 function inspect(x:Row){
 act(async()=>tab===1?{event:x,journal:await api('loans/'+x.loan_id+'/journal'),audit:await api('audit?event_id='+x.event_id)}:tab===2?{loan:x,journal:await api('loans/'+x.loan_id+'/journal')}:x)
 }
 const s=data[0]
 const items=data.filter(x=>JSON.stringify(x).toLowerCase().includes(filter.toLowerCase()))
 const nav=(i:number)=>{choose(i);query('');page('');set([]);show(undefined)}
 return <>
 <header className="flex items-center justify-between p-4 sm:px-10"><div className="flex items-center gap-3"><svg width="27" height="27" viewBox="0 0 27 27" fill="var(--accent)"><path d="M1 1h11v11H1zM15 1h11v11H15zM1 15h11v11H1zM15 20h11v6H15z"/></svg><b className="tracking-wider">LEDGERGRID</b><small>Synthetic lab</small></div><div className="flex items-center gap-2"><button onClick={()=>document.documentElement.classList.toggle('dark')}>Theme</button>{account&&<small>{account.username}</small>}{unlocked&&<button disabled={busy} onClick={logout}>{sessionMode?'Sign out':'Lock'}</button>}</div></header>
 <main className="max-w-7xl mx-auto px-4 sm:px-9 py-9">
 {checking?<p role="status">Checking your session…</p>:!unlocked?sessionMode?
 <section className="max-w-md mx-auto p-8 mt-14">
  <h1>Sign in to Ledgergrid</h1>
  <form className="grid gap-4 mt-6" onSubmit={login}>
   <label className="grid gap-1">Username<input name="username" required autoComplete="username" maxLength={32}/></label>
   <label className="grid gap-1">Password<input name="password" required type="password" autoComplete="current-password" maxLength={128}/></label>
   {loginError&&<p role="alert">{loginError}</p>}
   <button className="active" disabled={busy}>{busy?'Signing in…':'Sign in'}</button>
  </form>
 </section>:
 <section className="max-w-md mx-auto p-8 mt-20"><small>Local environment</small><h1>Operations console</h1><p className="my-4">Enter a viewer, writer or operator token from your local .env file.</p><form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();auth(String(new FormData(e.currentTarget).get('key')).trim())}}><input required name="key" aria-label="Local token" type="password" autoComplete="off"/><button className="active">Unlock</button></form></section>:<>
 <nav className="flex flex-wrap gap-2">{tabs.map((x,i)=><button key={x} className={i===tab?'active':''} onClick={()=>nav(i)}>{x}</button>)}</nav>
 <div className="flex flex-wrap items-center gap-3 my-7"><h1 className="mr-auto">{tabs[tab]}</h1>{tab===4&&<button onClick={()=>act(()=>api('audit/verify'))}>Verify chain</button>}{tab!==0&&tab!==5&&<input aria-label="Filter current page" placeholder="Filter current page" value={filter} onChange={e=>query(e.target.value)}/>}<button onClick={()=>refresh(tick+1)}>Refresh</button></div>
 {tab===5&&<section className="p-6 overflow-auto"><small>Recorded local experiments · 31 Dec 2026</small><h2 className="text-xl my-3">Service interruptions</h2><table className="w-full"><thead><tr><th>Service</th><th>Stopped</th><th>Applied</th><th>After start returned</th></tr></thead><tbody>{[["Worker","60.008 s",10,"642 ms"],["Kafka","5.011 s",1,"16,241 ms"],["PostgreSQL","8.096 s",1,"3,939 ms"]].map(row=><tr key={row[0]}>{row.map(x=><td key={x}>{x}</td>)}</tr>)}</tbody></table><p className="my-4">Single trials with synthetic acquisitions. Measurements exclude the restart command duration. The database outage returned HTTP 503 before retry.</p><small>k6 · core-1231-a · 25 second profile</small><p className="my-2">299 acquisitions · 11.74/s overall · p50 75 ms · p95 123 ms · p99 129 ms</p><p>Source files in docs/experiments include the seeds, test conditions and limitations.</p></section>}
 {err&&<p role="alert" className="mb-4">{err}</p>}
 {!tab&&s?<div className="grid grid-cols-2 md:grid-cols-3 gap-4">{Object.entries({'Accepted':s.accepted,'Completed in 60s':s.due?(100*s.on_time/s.due).toFixed(1)+'%':'—','P95 seconds':s.p95_seconds?.toFixed(3)??'—','Pending':s.pending,'Oldest pending · s':s.oldest_pending_seconds.toFixed(1),'Unpublished':s.outbox_pending,'Retrying':s.retrying,'Dead letters':s.dead_letters,'Batch exceptions':s.discrepancies}).map(([k,v])=><article key={k} className="p-5"><small>{k}</small><div className="text-3xl mt-5 font-semibold tabular-nums">{v}</div></article>)}<p className="col-span-full">All local sources · {s.due} non-rejected commands past deadline · latest run per batch</p></div>:null}
 {!!tab&&tab!==5&&<section className="overflow-auto"><table className="w-full"><thead><tr><th>Detail</th>{cols[tab].map(k=><th key={k}>{k.replaceAll('_',' ')}</th>)}</tr></thead><tbody>{items.map((x,i)=><tr key={i}><td><button onClick={()=>inspect(x)}>Inspect</button></td>{cols[tab].map(k=><td key={k}>{k==='exceptions'?x.exceptions.length:(x.body??x)[k]??'—'}</td>)}</tr>)}</tbody></table>{!items.length&&<p className="p-5">No rows to display</p>}</section>}
 {!!tab&&tab!==5&&<div className="flex gap-2 mt-3">{cursor&&<button onClick={()=>page('')}>First page</button>}{data.length===100&&<button onClick={()=>page(data[99][['','event_id','loan_id','run_id','seq'][tab]])}>Next page</button>}</div>}
 {detail&&<dialog open className="fixed inset-0 m-auto max-w-3xl w-11/12 max-h-[80vh] overflow-auto p-6 shadow-2xl text-inherit"><button className="float-right" onClick={()=>show(undefined)}>Close</button><strong>Record detail</strong>
 {detail.event?.status==='DLQ'&&(!sessionMode||account?.role==='OPERATOR')&&<button onClick={()=>{const reason=prompt('Operator replay reason');if(reason&&confirm('Replay this event with the same identity?'))act(()=>api('events/'+detail.event.event_id+'/replay',{reason}))}}>Request replay</button>}
 <pre className="mt-6">{JSON.stringify(detail,null,2)}</pre></dialog>}
 </>}
 </main></>
}
createRoot(document.getElementById('root')!).render(
  sessionMode && window.location.pathname === '/' ? <Landing/> : <Console/>
)

