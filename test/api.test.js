import test from 'node:test'
import assert from 'node:assert/strict'
import { io as ioClient } from 'socket.io-client'
import { http, startTestRuntime, waitFor } from '../test-utils/helpers.js'

function openSocket(baseUrl) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, { transports: ['websocket'], reconnection: false, timeout: 3000 })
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

test('REST API, plugin routes and realtime fleet events work end-to-end', async () => {
  const ctx = await startTestRuntime({ MAX_BOTS: '1' })
  let socket
  try {
    const baseUrl = ctx.baseUrl

    // Static shell and security headers.
    const index = await fetch(`${baseUrl}/`)
    const html = await index.text()
    assert.equal(index.status, 200)
    assert.match(html, /БОТФАБРИКА/)
    assert.match(index.headers.get('content-security-policy'), /default-src 'self'/)
    assert.equal(index.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(index.headers.get('x-frame-options'), 'DENY')
    assert.match(html, /id="command-input"/)
    const script = await fetch(`${baseUrl}/js/main.js`)
    assert.equal(script.status, 200)
    assert.match(script.headers.get('content-type'), /javascript/)

    let res = await http(baseUrl, '/api/state')
    assert.equal(res.status, 200)
    assert.deepEqual(res.data.bots, [])
    assert.deepEqual(res.data.plugins.map((plugin) => plugin.id), ['core', 'auto', 'movement', 'antiafk', 'inventory', 'mining', 'combat'])
    assert.deepEqual(res.data.pluginErrors, [])
    assert.equal(res.data.config.defaultVersion, '1.21.11')
    assert.ok(res.data.config.versions.includes('1.21.11'))
    assert.equal(res.data.config.authRequired, false)

    res = await http(baseUrl, '/api/plugins')
    assert.equal(res.status, 200)
    assert.equal(res.data.plugins.length, 7)

    // Plugin-owned HTTP routes are mounted under /api/plugins/<id> and receive services.
    res = await http(baseUrl, '/api/plugins/inventory/widget?botId=missing')
    assert.equal(res.status, 200)
    assert.deepEqual(res.data.items[0], { label: 'Инвентарь', value: '—' })
    res = await http(baseUrl, '/api/plugins/movement/widget')
    assert.equal(res.status, 200)
    assert.equal(res.data.items[0].label, 'Движение')
    res = await http(baseUrl, '/api/plugins/does-not-exist/widget')
    assert.equal(res.status, 404)

    res = await http(baseUrl, '/api/not-a-route')
    assert.equal(res.status, 404)
    assert.equal(res.data.error.code, 'not_found')

    // Action validation happens before target resolution.
    res = await http(baseUrl, '/api/actions/movement/goto', { method: 'POST', body: { target: 'all', params: {} } })
    assert.equal(res.status, 400)
    assert.equal(res.data.error.code, 'command_error')
    assert.match(res.data.error.message, /Не хватает параметра «X»/)
    res = await http(baseUrl, '/api/actions/movement/goto', { method: 'POST', body: { target: 'all', params: { x: 1, y: 2, z: 3 } } })
    assert.equal(res.status, 409)
    assert.equal(res.data.error.code, 'no_online_bots')
    res = await http(baseUrl, '/api/actions/nope/nope', { method: 'POST', body: {} })
    assert.equal(res.status, 404)
    assert.equal(res.data.error.code, 'action_not_found')

    // Validation cases that do not touch the network.
    const invalidCases = [
      [{ username: 'ab', host: '127.0.0.1', port: 25565, version: '1.21.11', auth: 'offline' }, 400, 'validation_error'],
      [{ username: 'GoodBot', host: '127.0.0.1', port: 25565, version: '1.0.0', auth: 'offline' }, 400, 'unsupported_version'],
      [{ username: 'GoodBot', host: '127.0.0.1', port: 25565, version: '1.21.11', auth: 'mojang' }, 400, 'validation_error'],
      [{ username: 'GoodBot', host: '127.0.0.1', port: 70000, version: '1.21.11', auth: 'offline' }, 400, 'validation_error'],
      [{ host: '127.0.0.1', port: 25565, version: '1.21.11', auth: 'offline' }, 400, 'validation_error'],
      [{ username: 'GoodBot', host: 'http://bad host', port: 25565, version: '1.21.11', auth: 'offline' }, 400, 'validation_error']
    ]
    for (const [body, status, code] of invalidCases) {
      res = await http(baseUrl, '/api/bots', { method: 'POST', body })
      assert.equal(res.status, status, JSON.stringify(body))
      assert.equal(res.data.error.code, code, JSON.stringify(body))
    }
    res = await http(baseUrl, '/api/bots', { method: 'POST', body: [] })
    assert.equal(res.status, 400)
    assert.equal(res.data.error.code, 'invalid_body')

    // Realtime subscription, then a real Mineflayer instance pointed at a closed port.
    socket = await openSocket(baseUrl)
    const events = []
    socket.onAny((event, ...args) => events.push({ event, args }))

    res = await http(baseUrl, '/api/bots', {
      method: 'POST',
      body: { name: 'TestBot', username: 'TestBot', host: '127.0.0.1', port: 1, version: '1.21.11', auth: 'offline' }
    })
    assert.equal(res.status, 201)
    const botId = res.data.bot.id
    assert.equal(res.data.bot.name, 'TestBot')
    assert.ok(['connecting', 'offline'].includes(res.data.bot.status))
    assert.equal(res.data.bot.version, '1.21.11')

    res = await http(baseUrl, '/api/bots', {
      method: 'POST',
      body: { name: 'Second', username: 'SecondBot', host: '127.0.0.1', port: 1, version: '1.21.11', auth: 'offline' }
    })
    assert.equal(res.status, 409)
    assert.equal(res.data.error.code, 'bot_limit')

    const offline = await waitFor(async () => {
      const state = await http(baseUrl, '/api/state')
      const bot = state.data.bots.find((item) => item.id === botId)
      return bot && bot.status === 'offline' && bot.error ? bot : null
    }, { label: 'bot connection failure' })
    assert.match(offline.error, /Сервер недоступен|соединение отклонено|ECONNREFUSED/i)
    assert.equal(offline.stats, null)

    await waitFor(() => events.some((entry) => entry.event === 'bot:update' && entry.args[0].id === botId && entry.args[0].status === 'offline' && entry.args[0].error), { label: 'bot:update offline event' })
    await waitFor(() => events.some((entry) => entry.event === 'feed:item' && entry.args[0].kind === 'error'), { label: 'feed:item error event' })
    const liveFeed = events.filter((entry) => entry.event === 'feed:item').map((entry) => entry.args[0])
    assert.ok(liveFeed.every((item) => item.id && item.ts && item.kind && typeof item.text === 'string'))
    assert.ok(liveFeed.some((item) => item.botId === botId && item.botName === 'TestBot'))

    // Commands to an offline bot fail cleanly without touching Minecraft.
    res = await http(baseUrl, '/api/command', { method: 'POST', body: { target: botId, input: 'hello' } })
    assert.equal(res.status, 409)
    assert.equal(res.data.error.code, 'bot_offline')
    res = await http(baseUrl, '/api/command', { method: 'POST', body: { target: 'all', input: 'hello' } })
    assert.equal(res.status, 409)
    assert.equal(res.data.error.code, 'no_online_bots')
    res = await http(baseUrl, '/api/chat', { method: 'POST', body: { target: botId, message: 'hello' } })
    assert.equal(res.status, 409)
    assert.equal(res.data.error.code, 'bot_offline')
    res = await http(baseUrl, '/api/command', { method: 'POST', body: { target: botId, input: '/help' } })
    assert.equal(res.status, 409)

    // Reconnect and disconnect lifecycle.
    res = await http(baseUrl, `/api/bots/${botId}/connect`, { method: 'POST', body: {} })
    assert.equal(res.status, 200)
    assert.ok(['connecting', 'offline'].includes(res.data.bot.status))
    await waitFor(async () => {
      const state = await http(baseUrl, '/api/state')
      const bot = state.data.bots.find((item) => item.id === botId)
      return bot && bot.status === 'offline' && bot.error
    }, { label: 'reconnect failure' })
    res = await http(baseUrl, `/api/bots/${botId}/disconnect`, { method: 'POST', body: {} })
    assert.equal(res.status, 200)
    assert.equal(res.data.bot.status, 'offline')

    // Delete and verify removal over HTTP and WebSocket.
    res = await http(baseUrl, `/api/bots/${botId}`, { method: 'DELETE' })
    assert.equal(res.status, 200)
    res = await http(baseUrl, '/api/state')
    assert.equal(res.data.bots.length, 0)
    await waitFor(() => events.some((entry) => entry.event === 'bot:remove' && entry.args[0] === botId), { label: 'bot:remove event' })
    res = await http(baseUrl, `/api/bots/${botId}/connect`, { method: 'POST', body: {} })
    assert.equal(res.status, 404)
    assert.equal(res.data.error.code, 'bot_not_found')
  } finally {
    if (socket) socket.close()
    await ctx.close()
  }
})

test('unknown API methods and malformed JSON return structured errors', async () => {
  const ctx = await startTestRuntime()
  try {
    const response = await fetch(`${ctx.baseUrl}/api/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ this is not json'
    })
    assert.equal(response.status, 400)
    const data = await response.json()
    assert.equal(data.error.code, 'invalid_json')

    const tooLarge = await fetch(`${ctx.baseUrl}/api/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'A'.repeat(70_000) })
    })
    assert.equal(tooLarge.status, 413)
    assert.equal((await tooLarge.json()).error.code, 'payload_too_large')
  } finally {
    await ctx.close()
  }
})
