// Exercise a disposable local stack with no published ports or persistent data.
import {execFileSync} from 'node:child_process'
import {randomUUID,randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'

const image=process.argv[2]
assert.match(image,/^ledgergrid-local:[0-9a-f]{40}$/)
const project='lg-fault-'+randomUUID()
const env={...process.env,CANDIDATE:image,PROFILE:'worker-crash',SEED:project,OPERATOR_ACCOUNTS:'',REQUIRE_NAMED_OPERATORS:'false',OTEL_EXPORTER_OTLP_ENDPOINT:''}
for(const key of ['DB_PASSWORD','APP_PASSWORD','WRITER_TOKEN','VIEWER_TOKEN','OPERATOR_TOKEN'])env[key]=randomBytes(32).toString('hex')
const docker=(...args)=>execFileSync('docker',args,{env,encoding:'utf8',timeout:390000,stdio:['pipe','pipe','inherit']}).trim()
assert(!env.DOCKER_HOST&&!env.DOCKER_CONTEXT && ['default','desktop-linux'].includes(docker('context','show')))
assert.match(docker('context','inspect','--format','{{.Endpoints.docker.Host}}'),/^(npipe:|unix:)/)
const dc=(...args)=>docker('compose','-p',project,'-f','compose.yaml','-f','compose.load.yaml','-f','deploy/ci/fault.yaml',...args)
const sql=q=>dc('exec','-T','db','psql','-U','postgres','-d','ledgergrid','-Atc',q)
console.log({project,image})
try{
 dc('up','-d','--no-build','--pull','never','--wait','--scale','worker=2','kafka','api','publisher','worker')
 const load=dc('run','-d','--no-deps','load').split(/\s+/).at(-1)
 assert.match(load,/^[0-9a-f]{64}$/)
 for(const threshold of [30,160,300]){
  const until=Date.now()+130000
  while(Number(sql('select count(*) from commands'))<threshold){
   assert(Date.now()<until,'load stalled')
   await wait(1000)
  }
  const workers=dc('ps','-q','worker').split(/\s+/)
  assert.equal(workers.length,2)
  const id=workers[threshold===160?1:0]
  assert.equal(docker('inspect','--format','{{index .Config.Labels "com.docker.compose.project"}}',id),project)
  docker('kill','--signal=KILL',id)
  await wait(3000)
  docker('start',id)
  console.log({workerRestartAt:threshold})
 }
 const exit=docker('wait',load)
 console.log(docker('logs',load).slice(-2400))
 assert.equal(exit,'0')
 const totals=sql("SELECT (SELECT count(*) FROM commands WHERE status='APPLIED'),(SELECT count(*) FROM loans WHERE status='CLOSED' AND outstanding_minor=0),(SELECT count(*) FROM journal_entries),(SELECT count(*) FROM journal_entries GROUP BY true::boolean HAVING sum(case side when 'DEBIT' then amount_minor else -amount_minor end)<>0)")
 console.log({totals})
 assert.equal(totals,'600|120|720|')
}finally{dc('down','--timeout','20')}
