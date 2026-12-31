import {randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
const keys=readFileSync('.env.example','utf8').trim().split(/\r?\n/)
writeFileSync('.env',keys.map(k=>k+randomBytes(32).toString('hex')).join('\n')+'\n',{flag:'wx',mode:0o600})
