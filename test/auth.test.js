import test from 'node:test'
import assert from 'node:assert/strict'
import { io as ioClient } from 'socket.io-client'
import { http, startTestRuntime } from '../test-utils/helpers.js'

function openSocket(baseUrl, cookie) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
      extraHeaders: cookie ? { Cookie: cookie } : {}
    })
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('socket connection timed out'))
    }, 5000)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('connect_error', (error) => {
      clearTimeout(timer)
      socket.close()
      reject(error)
    })
  })
}

test('password gate protects the API and Socket.IO, and rate-limits guessing', async () => {
  const ctx = await startTestRuntime({
    PANEL_PASSWORD: 'correct-horse-battery',
    SESSION_SECRET: 'unit-test-session-secret-0123456789abcdef',
    SESSION_TTL_DAYS: '2'
  })
  let socket
  try {
    const { baseUrl } = ctx

    let res = await http(baseUrl, '/api/state')
    assert.equal(res.status, 401)
    assert.equal(res.data.error.code, 'unauthorized')

    res = await http(baseUrl, '/api/health')
    assert.equal(res.status, 200)
    assert.equal(res.data.ok, true)

    res = await http(baseUrl, '/api/auth/status')
    assert.deepEqual(res.data, { authRequired: true, authenticated: false })

    res = await http(baseUrl, '/api/auth/login', { method: 'POST', body: { password: 'nope' } })
    assert.equal(res.status, 401)
    assert.equal(res.data.error.code, 'invalid_password')

    res = await http(baseUrl, '/api/auth/login', { method: 'POST', body: { password: 'correct-horse-battery' } })
    assert.equal(res.status, 200)
    const setCookie = res.headers.get('set-cookie')
    assert.match(setCookie, /^botfabrik_session=/)
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Strict/)
    assert.match(setCookie, /Max-Age=172800/)
    const cookie = setCookie.split(';')[0]

    res = await http(baseUrl, '/api/state', { cookie })
    assert.equal(res.status, 200)
    assert.equal(res.data.bots.length, 0)
    assert.equal(res.data.config.authRequired, true)

    res = await http(baseUrl, '/api/auth/status', { cookie })
    assert.deepEqual(res.data, { authRequired: true, authenticated: true })

    await assert.rejects(openSocket(baseUrl), /unauthorized/)
    await assert.rejects(openSocket(baseUrl, 'botfabrik_session=forged.signature'), /unauthorized/)

    socket = await openSocket(baseUrl, cookie)
    assert.equal(socket.connected, true)
    socket.close()
    socket = null

    // One failed attempt above was reset by a successful login. Burn five more.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      res = await http(baseUrl, '/api/auth/login', { method: 'POST', body: { password: 'wrong' } })
      assert.equal(res.status, 401)
    }
    res = await http(baseUrl, '/api/auth/login', { method: 'POST', body: { password: 'correct-horse-battery' } })
    assert.equal(res.status, 429)
    assert.equal(res.data.error.code, 'too_many_attempts')
    assert.ok(Number(res.headers.get('retry-after')) > 0)

    // Existing stateless sessions keep working while the login form is throttled.
    res = await http(baseUrl, '/api/state', { cookie })
    assert.equal(res.status, 200)

    res = await http(baseUrl, '/api/auth/logout', { method: 'POST', body: {}, cookie })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('set-cookie'), /Max-Age=0/)
  } finally {
    if (socket) socket.close()
    await ctx.close()
  }
})

test('the panel is open when PANEL_PASSWORD is empty', async () => {
  const ctx = await startTestRuntime({ PANEL_PASSWORD: '' })
  try {
    const res = await http(ctx.baseUrl, '/api/state')
    assert.equal(res.status, 200)
    assert.equal(res.data.config.authRequired, false)
    const login = await http(ctx.baseUrl, '/api/auth/login', { method: 'POST', body: {} })
    assert.equal(login.status, 200)
    assert.equal(login.data.authRequired, false)
  } finally {
    await ctx.close()
  }
})
