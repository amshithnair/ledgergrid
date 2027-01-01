import { createServer } from 'node:http'
import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const scrypt = promisify(derive)
const config = JSON.parse(await readFile(process.env.ACCOUNTS_FILE || '/run/ledgergrid/accounts.json', 'utf8'))
const dist = process.env.CONSOLE_DIST || '/app/dist'
const origin = new URL(process.env.PUBLIC_ORIGIN).origin
const upstream = new URL(process.env.LEDGERGRID_UPSTREAM)
const accountNames = ['operator', 'viewer']
for (const name of accountNames) {
  const account = config[name]
  if (!account || !/^[a-f0-9]{64}$/.test(account.salt) ||
      !/^[a-f0-9]{64}$/.test(account.hash) || account.token.length < 32) {
    throw new Error('Missing or invalid gateway account')
  }
}
if (config.operator.token === config.viewer.token) throw new Error('Accounts require distinct API roles')

const lifetime = 8 * 60 * 60 * 1000
const cookieName = '__Host-ledgergrid'
const cookieFlags = 'Path=/; Secure; HttpOnly; SameSite=Strict'
const sessions = new Map()
let attempts = 0
let windowEnd = 0
let checking = 0
const expire = () => {
  for (const [id, session] of sessions) if (session.expires <= Date.now()) sessions.delete(id)
}
setInterval(expire, 60_000).unref()

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function sessionId(req) {
  const prefix = cookieName + '='
  const cookie = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(prefix))
  return cookie?.slice(prefix.length)
}

async function signIn(req, res) {
  if (req.headers['content-type'] !== 'application/json') return json(res, 415, { message: 'Expected JSON.' })
  const now = Date.now()
  if (now >= windowEnd) { attempts = 0; windowEnd = now + 60_000 }
  if (attempts >= 30 || checking >= 2) return json(res, 429, { message: 'Too many attempts. Try again shortly.' })
  attempts++
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024) return json(res, 413, { message: 'Sign-in request too large.' })
    chunks.push(chunk)
  }
  let input
  try { input = JSON.parse(Buffer.concat(chunks)) }
  catch { return json(res, 400, { message: 'Invalid sign-in request.' }) }
  const { username, password } = input ?? {}
  if (typeof username !== 'string' || typeof password !== 'string' || password.length > 128) {
    return json(res, 400, { message: 'Invalid sign-in request.' })
  }
  const known = accountNames.includes(username)
  const account = config[known ? username : 'viewer']
  checking++
  let matches
  try {
    const hash = await scrypt(password, Buffer.from(account.salt, 'hex'), 32)
    matches = timingSafeEqual(hash, Buffer.from(account.hash, 'hex'))
  } finally { checking-- }
  if (!known || !matches) return json(res, 401, { message: 'Incorrect username or password.' })
  expire()
  if (sessions.size >= 128) sessions.delete(sessions.keys().next().value)
  sessions.delete(sessionId(req))
  const id = randomBytes(32).toString('hex')
  sessions.set(id, { username, expires: Date.now() + lifetime })
  res.setHeader('Set-Cookie', `${cookieName}=${id}; Max-Age=${lifetime / 1000}; ${cookieFlags}`)
  return json(res, 200, { username, role: username.toUpperCase() })
}

async function proxy(req, res, session) {
  if (!session) return json(res, 401, { code: 'AUTH_REQUIRED' })
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { code: 'METHOD_NOT_ALLOWED' })
  if (req.method === 'POST' && session.username !== 'operator') return json(res, 403, { code: 'FORBIDDEN' })
  const headers = { Authorization: 'Bearer ' + config[session.username].token }
  for (const name of ['content-type', 'idempotency-key']) if (req.headers[name]) headers[name] = req.headers[name]
  const response = await fetch(upstream.origin + req.url, {
    method: req.method, headers, redirect: 'error', signal: AbortSignal.timeout(35_000),
    ...(req.method === 'POST' ? { body: req, duplex: 'half' } : {}),
  })
  for (const name of ['content-type', 'x-request-id']) if (response.headers.has(name)) {
    res.setHeader(name, response.headers.get(name))
  }
  res.statusCode = response.status
  res.end(Buffer.from(await response.arrayBuffer()))
}

const index = await readFile(join(dist, 'index.html'))
const allowedTypes = { js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml' }
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  try {
    if (req.method !== 'GET' && req.headers.origin !== origin) return json(res, 403, { code: 'ORIGIN_REQUIRED' })
    const id = sessionId(req)
    const value = sessions.get(id)
    const active = value && value.expires > Date.now() ? value : undefined
    if (req.url === '/auth/login' && req.method === 'POST') return await signIn(req, res)
    if (req.url === '/auth/logout' && req.method === 'POST') {
      sessions.delete(id)
      res.setHeader('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieFlags}`)
      return json(res, 200, { signedOut: true })
    }
    if (req.url === '/auth/session' && req.method === 'GET') {
      return active
        ? json(res, 200, { username: active.username, role: active.username.toUpperCase() })
        : json(res, 401, { code: 'AUTH_REQUIRED' })
    }
    if (req.url.startsWith('/api/v1/')) return await proxy(req, res, active)
    if (req.method !== 'GET') return json(res, 405, { code: 'METHOD_NOT_ALLOWED' })
    if (req.url === '/' || req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(index)
    }
    if (req.url === '/ledgergrid.svg') {
      const icon = await readFile(join(dist, 'ledgergrid.svg'))
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
      return res.end(icon)
    }
    const asset = req.url.match(/^\/assets\/([a-zA-Z0-9_-]+\.(js|css|woff2|svg))$/)
    if (!asset) return json(res, 404, { code: 'NOT_FOUND' })
    let data
    try { data = await readFile(join(dist, 'assets', asset[1])) }
    catch (error) {
      if (error.code === 'ENOENT') return json(res, 404, { code: 'NOT_FOUND' })
      throw error
    }
    res.writeHead(200, { 'Content-Type': allowedTypes[asset[2]] })
    return res.end(data)
  } catch {
    if (!res.headersSent) return json(res, 502, { code: 'REQUEST_FAILED' })
    res.destroy()
  }
})
server.requestTimeout = 15_000
server.headersTimeout = 10_000
server.listen(Number(process.env.PORT || 8080), '0.0.0.0')
