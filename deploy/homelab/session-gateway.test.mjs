import { spawn } from 'node:child_process'
import { randomBytes, scryptSync } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('gateway enforces sessions, write roles, origin and logout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ledgergrid-session-'))
  const origin = 'https://ledgergrid.example.test'
  const accounts = {}
  const passwords = {}
  for (const role of ['operator', 'viewer']) {
    const salt = randomBytes(32)
    passwords[role] = randomBytes(32).toString('hex')
    accounts[role] = {
      salt: salt.toString('hex'),
      hash: scryptSync(passwords[role], salt, 32).toString('hex'),
      token: randomBytes(32).toString('hex'),
    }
  }
  const upstream = createServer((req, res) => {
    req.resume()
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'POST' && req.headers.authorization !== 'Bearer ' + accounts.operator.token) {
      res.statusCode = 403
    }
    res.end(JSON.stringify({ received: req.method }))
  })
  let gateway
  try {
    const config = join(dir, 'accounts.json')
    await writeFile(config, JSON.stringify(accounts), { mode: 0o600 })
    await writeFile(join(dir, 'index.html'), '<title>Ledgergrid</title>')
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const port = upstream.address().port === 28379 ? 28380 : 28379
    gateway = spawn(process.execPath, ['deploy/homelab/session-gateway.mjs'], {
      stdio: 'inherit',
      env: { ...process.env, ACCOUNTS_FILE: config, CONSOLE_DIST: dir, PORT: String(port),
        LEDGERGRID_UPSTREAM: 'http://127.0.0.1:' + upstream.address().port, PUBLIC_ORIGIN: origin },
    })
    const base = 'http://127.0.0.1:' + port
    let page
    for (let i = 0; i < 50; i++) {
      try { page = await fetch(base + '/login'); break } catch { await wait(50) }
    }
    assert.equal(page?.status, 200)
    assert.equal(page.headers.has('www-authenticate'), false)
    const request = (path, { method = 'GET', cookie, body, from = origin } = {}) => {
      const headers = { Origin: from, 'Content-Type': 'application/json' }
      if (cookie) headers.Cookie = cookie
      return fetch(base + path, { method, headers, body: JSON.stringify(body) })
    }
    assert.equal((await request('/api/v1/overview')).status, 401)
    assert.equal((await request('/auth/login', { method: 'POST', from: 'https://other.example' })).status, 403)
    for (const username of ['viewer', 'operator']) {
      const login = await request('/auth/login', { method: 'POST', body: { username, password: passwords[username] } })
      assert.equal(login.status, 200)
      const header = login.headers.get('set-cookie')
      assert.match(header, /; Secure; HttpOnly; SameSite=Strict/)
      const cookie = header.split(';')[0]
      assert.equal((await request('/api/v1/overview', { cookie })).status, 200)
      const options = { method: 'POST', cookie, body: { reason: 'integration proof' } }
      assert.equal((await request('/api/v1/events/x/replay', options)).status, username === 'viewer' ? 403 : 200)
      assert.equal((await request('/api/v1/events/x/replay', { ...options, from: 'https://other.example' })).status, 403)
      assert.equal((await request('/auth/logout', { method: 'POST', cookie })).status, 200)
      assert.equal((await request('/api/v1/overview', { cookie })).status, 401)
    }
  } finally {
    if (gateway && gateway.exitCode === null && gateway.signalCode === null) {
      gateway.kill()
      await once(gateway, 'exit')
    }
    upstream.close()
    await rm(dir, { recursive: true, force: true })
  }
})
