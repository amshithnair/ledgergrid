// Optional Windows loopback bridge when WSL localhost forwarding is unavailable.
import net from 'node:net'
import { spawn } from 'node:child_process'

if (process.platform !== 'win32') throw new Error('Run this bridge from Windows Node.js.')
const bridge = `
const s = require('net').connect(18087, '127.0.0.1');
process.stdin.pipe(s); s.pipe(process.stdout);
s.on('error', () => process.exit(1));
s.on('close', () => process.exit());
`
const server = net.createServer(client => {
  const child = spawn('wsl.exe', ['-d', 'LedgergridCI', '-u', 'lgcontroller', '--exec',
    '/opt/lg-tools/node-v22.23.2-linux-x64/bin/node', '-e', bridge], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  })
  client.pipe(child.stdin)
  child.stdout.pipe(client)
  child.stdin.on('error', () => client.destroy())
  child.stdout.on('error', () => client.destroy())
  child.on('error', () => client.destroy())
  client.on('error', () => child.kill())
  client.on('close', () => child.kill())
  child.on('exit', () => client.destroy())
})
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Port 18087 is already in use. Check the existing Jenkins dashboard first.'
    : error.message)
  process.exitCode = 1
})
server.listen(18087, '127.0.0.1', () => console.log('Jenkins: http://127.0.0.1:18087/job/ledgergrid/'))
