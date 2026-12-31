// Never restore into the lab. All writes go to a unique, networkless tmpfs container.
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'

const docker=(args,input)=>execFileSync('docker',args,{input,maxBuffer:128*1024*1024,timeout:120000})
const image=readFileSync('compose.yaml','utf8').match(/image: (postgres:\S+@sha256:[a-f0-9]{64})/)[1]
const name='lg-restore-'+randomUUID()
const seed=docker(['compose','exec','-T','db','pg_dump','-U','postgres','-Fc','ledgergrid'])
const container=docker(['run','-d','--rm','--name',name,'--network','none','--tmpfs','/var/lib/postgresql/data:rw,size=384m','--tmpfs','/tmp:rw,size=512m','-e','POSTGRES_HOST_AUTH_METHOD=trust',image,'postgres','-c','archive_mode=on','-c','archive_command=mkdir -p /tmp/archive && cp %p /tmp/archive/%f']).toString().trim()
assert.match(container,/^[a-f0-9]{64}$/)
const run=(args,input)=>docker(['exec','-i',container,...args],input)
const sql=(db,q)=>run(['psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-At','-d',db],q).toString().trim()
const restore=(db,data)=>run(['pg_restore','--exit-on-error','--single-transaction','-U','postgres','-d',db],data)
const tables=['commands','loans','business_operations','processed_events','journal_transactions','outbox','expected_batches','reconciliation_runs','audit_events','audit_heads','replay_requests','goose_db_version','broker_quarantine']
const signature=db=>createHash('sha256').update(sql(db,tables.map(t=>
 "select '"+t+"',count(*),sha256(convert_to(coalesce(string_agg(to_jsonb(x)::text,E'\\n' order by to_jsonb(x)::text),''),'UTF8')) from "+t+" x;"
).join('\n'))).digest('hex')
try {
 for(let i=0;i<60;i++){
  try{run(['pg_isready','-h','127.0.0.1','-U','postgres']);break}
  catch(err){if(i===59)throw err;await wait(500)}
 }
 sql('postgres','CREATE ROLE lg_runtime; CREATE DATABASE fixture;')
 restore('fixture',seed)
 sql('fixture','CREATE TABLE recovery_probe(id int primary key, committed timestamptz default clock_timestamp()); INSERT INTO recovery_probe(id) VALUES (1);')
 const original=signature('fixture')
 const backup=run(['pg_dump','-U','postgres','-Fc','fixture'])
 await wait(1000)
 sql('fixture','INSERT INTO recovery_probe(id) VALUES (2)')
 const lossWindowMs=Number(sql('fixture','SELECT round(extract(epoch from max(committed)-min(committed))*1000) FROM recovery_probe'))
 const start=performance.now()
 sql('postgres','CREATE DATABASE restored;')
 restore('restored',backup)
 assert.equal(signature('restored'),original)
 assert.equal(sql('restored','SELECT array_agg(id) FROM recovery_probe'),'{1}')
 assert.equal(sql('restored',`SELECT count(*) FROM (SELECT event_id,currency FROM journal_entries GROUP BY 1,2
 HAVING count(*)<>2 OR sum(CASE WHEN side='DEBIT' THEN amount_minor ELSE -amount_minor END)<>0) invalid`),'0')
 const counts=sql('restored','SELECT (SELECT count(*) FROM journal_transactions),(SELECT count(*) FROM expected_batches),(SELECT count(*) FROM audit_events)')
 assert(counts.split('|').every(n=>Number(n)>0),'Run the smoke test before this exercise')
 const physical=performance.now()
 const recovered=docker(['exec','-i','-u','postgres',container,'sh','-eu'],`
pg_basebackup -U postgres -D /tmp/base -X stream -c fast
pg_verifybackup /tmp/base
psql -X -v ON_ERROR_STOP=1 -d fixture <<'SQL'
INSERT INTO recovery_probe(id) VALUES (3);
SELECT pg_create_restore_point('ledgergrid_safe');
INSERT INTO recovery_probe(id) VALUES (4);
SELECT pg_switch_wal();
SQL
cat >> /tmp/base/postgresql.auto.conf <<'CONF'
archive_mode = off
restore_command = 'cp /tmp/archive/%f %p'
recovery_target_name = 'ledgergrid_safe'
recovery_target_action = 'promote'
listen_addresses = ''
unix_socket_directories = '/tmp'
port = 5440
CONF
touch /tmp/base/recovery.signal
pg_ctl -D /tmp/base -l /tmp/pitr.log -t 45 -w start || { tail -20 /tmp/pitr.log; exit 1; }
for attempt in $(seq 1 30); do
  if [ "$(psql -X -h /tmp -p 5440 -At -d fixture -c 'SELECT pg_is_in_recovery()')" = f ]; then break; fi
  sleep 1
done
psql -X -h /tmp -p 5440 -At -d fixture -c 'SELECT array_agg(id ORDER BY id),pg_is_in_recovery() FROM recovery_probe'
pg_ctl -D /tmp/base -m fast -w stop
`).toString()
 assert.match(recovered,/\{1,2,3\}\|f/)
 console.log({verifiedRestorePoint:'ledgergrid_safe',retainedMarkers:[1,2,3],excludedMarker:4,baseBackupAndRecoveryMs:Math.round(performance.now()-physical)})
 console.log(JSON.stringify({counts,verifiedTables:tables.length,archiveBytes:backup.length,markerGapMs:lossWindowMs,missingPostSnapshotMarkers:1,restoreAndCheckMs:Math.round(performance.now()-start)},null,2))
} finally {
 docker(['stop','-t','15',container])
}
