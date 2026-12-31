import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
const env={...process.env}
for(const line of readFileSync('.env','utf8').split(/\r?\n/)){
 const [key,value]=line.split('=')
 if(['WRITER_TOKEN','OPERATOR_TOKEN'].includes(key))env[key]=value
}
const r=spawnSync('go',['run','-p','2','./cmd/workflow',...process.argv.slice(2)],{stdio:'inherit',env})
process.exitCode=r.status??1
