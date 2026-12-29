import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import mineflayer from 'mineflayer'
import { AppError } from './errors.js'
import { describeConnectionError, describeEndReason, flattenReason, round } from './botUtils.js'

const AUTH_MODES = new Set(['offline', 'microsoft'])
const FEED_KINDS = new Set(['chat', 'system', 'action', 'out', 'error'])
const MAX_FEED_TEXT = 2000
const HOST_PATTERN = /^[A-Za-z0-9._:\-[\]]+$/
// Proxy networks such as BungeeCord/CheatBungee move a player to the game
// server with a "transfer" packet. Cap the chain so a misbehaving proxy cannot
// spin the bot forever.
const MAX_TRANSFERS = 3

function chatVariants(author, text) {
  const name = String(author ?? '')
  const body = String(text ?? '')
  return new Set([
    `<${name}> ${body}`,
    `${name}: ${body}`,
    `${name} » ${body}`,
    `${name} > ${body}`,
    `<${name}> ${name}: ${body}`,
    body
  ])
}

/**
 * Owns the fleet: every bot record, its Mineflayer instance, live state and the
 * shared activity feed. Plugin actions go through CommandService, not here.
 */
export class BotManager extends EventEmitter {
  constructor({ config, logger }) {
    super()
    this.config = config
    this.logger = logger
    this.bots = new Map()
    this.feed = []
    this.services = null
    this.statsTimer = null
    this.supportedVersions = [...mineflayer.testedVersions]
  }

  setServices(services) {
    this.services = services
  }

  // ---------------------------------------------------------------- validation

  _validateCreate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new AppError('Тело запроса должно быть JSON-объектом', { code: 'invalid_body' })
    }
    const auth = input.auth === undefined ? 'offline' : String(input.auth).trim().toLowerCase()
    if (!AUTH_MODES.has(auth)) {
      throw new AppError('auth должен быть «offline» или «microsoft»', { code: 'validation_error' })
    }

    const username = typeof input.username === 'string' ? input.username.trim() : ''
    if (!username) throw new AppError('Укажите имя бота (username)', { code: 'validation_error' })
    if (auth === 'offline') {
      if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
        throw new AppError('Для offline-входа имя должно состоять из 3–16 латинских букв, цифр и «_»', { code: 'validation_error' })
      }
    } else if (username.length > 254 || /\s/.test(username)) {
      throw new AppError('Для Microsoft укажите профиль без пробелов (обычно email)', { code: 'validation_error' })
    }

    const host = (typeof input.host === 'string' ? input.host.trim() : '') || this.config.mcHost
    if (host.length > 253 || !HOST_PATTERN.test(host)) {
      throw new AppError('Некорректный адрес сервера: укажите IP или домен без протокола и пробелов', { code: 'validation_error' })
    }

    const rawPort = input.port === undefined || input.port === null || input.port === '' ? this.config.mcPort : input.port
    const port = typeof rawPort === 'number' ? rawPort : Number.parseInt(String(rawPort), 10)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new AppError('Порт должен быть целым числом от 1 до 65535', { code: 'validation_error' })
    }

    const version = (typeof input.version === 'string' && input.version.trim()) || this.config.mcVersion
    if (!this.supportedVersions.includes(version)) {
      throw new AppError(`Версия Minecraft «${version}» не поддерживается Mineflayer`, {
        code: 'unsupported_version',
        details: { supported: this.supportedVersions }
      })
    }

    const rawName = typeof input.name === 'string' ? input.name.trim() : ''
    const fallbackName = auth === 'microsoft' ? username.split('@')[0] : username
    const name = rawName || fallbackName
    if (!name || name.length > 32) throw new AppError('Название бота должно быть от 1 до 32 символов', { code: 'validation_error' })
    if (/[\u0000-\u001f\u007f]/.test(name)) throw new AppError('Название бота содержит недопустимые символы', { code: 'validation_error' })

    return { name, host, port, username, auth, version }
  }

  // ------------------------------------------------------------------ lifecycle

  create(input) {
    const data = this._validateCreate(input)
    if (this.bots.size >= this.config.maxBots) {
      throw new AppError(`Достигнут лимит ботов (${this.config.maxBots}). Удалите лишнего или увеличьте MAX_BOTS`, { status: 409, code: 'bot_limit' })
    }
    if ([...this.bots.values()].some((bot) => bot.name.toLowerCase() === data.name.toLowerCase())) {
      throw new AppError(`Бот с именем «${data.name}» уже есть в панели`, { status: 409, code: 'duplicate_name' })
    }

    const record = {
      ...data,
      id: randomUUID(),
      createdAt: Date.now(),
      status: 'offline',
      error: null,
      authPrompt: null,
      connectedAt: null,
      bot: null,
      pluginContexts: new Map(),
      kickReason: null,
      lastErrorText: null,
      lastErrorFeed: null,
      lastErrorFeedAt: 0,
      recentChats: [],
      spawnCount: 0,
      transferHops: 0
    }
    this.bots.set(record.id, record)
    this.logger.info(`Бот «${record.name}» добавлен: ${record.host}:${record.port}, версия ${record.version}, вход ${record.auth}`)
    this.pushFeed({ kind: 'system', botId: record.id, text: `Бот ${record.name} добавлен` })
    this._launch(record)
    return this.publicBot(record)
  }

  connect(id) {
    const record = this.require(id)
    if (record.bot) {
      throw new AppError(record.status === 'connecting' ? 'Бот уже подключается' : 'Бот уже подключён', { status: 409, code: 'bot_busy' })
    }
    this._launch(record)
    return this.publicBot(record)
  }

  disconnect(id) {
    const record = this.require(id)
    if (!record.bot && record.status === 'offline') return this.publicBot(record)
    this._disconnectRecord(record, { emitUpdate: true, feed: true })
    return this.publicBot(record)
  }

  remove(id) {
    const record = this.require(id)
    this._disconnectRecord(record, { emitUpdate: false, feed: false })
    this.bots.delete(id)
    this.logger.info(`Бот «${record.name}» удалён`)
    this.emit('bot:remove', id)
    this.pushFeed({ kind: 'system', text: `Бот ${record.name} удалён` })
  }

  shutdown() {
    if (this.statsTimer) clearInterval(this.statsTimer)
    this.statsTimer = null
    for (const record of this.bots.values()) this._disconnectRecord(record, { emitUpdate: false, feed: false })
  }

  _launch(record, { host = record.host, port = record.port, transferHops = 0 } = {}) {
    record.host = host
    record.port = port
    record.transferHops = transferHops
    record.status = 'connecting'
    record.error = null
    record.authPrompt = null
    record.connectedAt = null
    record.kickReason = null
    record.lastErrorText = null
    record.recentChats = []
    record.spawnCount = 0
    record.bot = null
    if (record.pluginContexts.size) this.services?.plugins?.teardownBot(record, null)

    let bot
    try {
      const options = {
        host: record.host,
        port: record.port,
        username: record.username,
        version: record.version,
        auth: record.auth,
        brand: 'vanilla',
        checkTimeoutInterval: 60_000,
        hideErrors: true,
        logErrors: false,
        profilesFolder: this.config.profilesDir
      }
      if (record.auth === 'microsoft') {
        options.onMsaCode = (data) => this._handleMsaCode(record, bot, data)
      }
      bot = mineflayer.createBot(options)
    } catch (error) {
      record.status = 'offline'
      record.error = `Не удалось запустить бота: ${error.message}`
      this.logger.error(`Не удалось создать бота «${record.name}»: ${error.message}`)
      this.pushFeed({ kind: 'error', botId: record.id, text: record.error })
      this.emit('bot:update', this.publicBot(record))
      return
    }

    record.bot = bot
    this._attach(record, bot)
    // External Mineflayer plugins are injected only after inject_allowed.
    // Running setups here guarantees pathfinder/pvp/tool exist before plugins
    // touch them, and still happens before the first spawn event.
    bot.once('inject_allowed', () => {
      if (record.bot !== bot) return
      try {
        this.services?.plugins?.setupBot(record, bot)
      } catch (error) {
        this.logger.error(`Ошибка инициализации плагинов для «${record.name}»`, error)
      }
      this.emit('bot:update', this.publicBot(record))
    })
    this.pushFeed({ kind: 'system', botId: record.id, text: `Подключение к ${record.host}:${record.port} (${record.version})` })
    this.emit('bot:update', this.publicBot(record))
  }

  _handleMsaCode(record, bot, data) {
    if (record.bot !== bot) return
    const code = String(data?.user_code || '')
    if (!code) return
    const uri = String(data?.verification_uri || 'https://www.microsoft.com/link')
    record.authPrompt = { userCode: code, verificationUri: uri }
    this.pushFeed({ kind: 'system', botId: record.id, text: `Microsoft: откройте ${uri} и введите код ${code}` })
    this.logger.info(`Microsoft-вход для «${record.name}»: код ${code}, ссылка ${uri}`)
    this.emit('bot:update', this.publicBot(record))
  }

  _handleEnd(record, bot, reason) {
    const kickReason = record.kickReason
    const lastError = record.lastErrorText
    const message = kickReason || lastError || describeEndReason(reason) || 'Соединение закрыто'

    record.bot = null
    record.status = 'offline'
    record.connectedAt = null
    record.authPrompt = null
    record.error = message
    record.kickReason = null
    record.lastErrorText = null
    record.recentChats = []
    record.spawnCount = 0
    try {
      this.services?.plugins?.teardownBot(record, bot)
    } catch (error) {
      this.logger.error(`Ошибка остановки плагинов для «${record.name}»`, error)
    }
    this.logger.warn(`Бот «${record.name}» отключён: ${message}`)
    this.pushFeed({ kind: kickReason || lastError ? 'error' : 'system', botId: record.id, text: `Бот отключён: ${message}` })
    this.emit('bot:update', this.publicBot(record))
  }

  _disconnectRecord(record, { emitUpdate = true, feed = true } = {}) {
    const bot = record.bot
    const wasActive = Boolean(bot) || record.status !== 'offline'
    record.bot = null
    if (bot) {
      try {
        this.services?.plugins?.teardownBot(record, bot)
      } catch (error) {
        this.logger.error(`Ошибка остановки плагинов для «${record.name}»`, error)
      }
      try {
        bot.quit('Отключён из панели')
      } catch {
        try {
          bot.end('disconnect.quitting')
        } catch {
          // The socket may already be closed.
        }
      }
    } else {
      this.services?.plugins?.teardownBot(record, null)
    }
    record.status = 'offline'
    record.error = null
    record.connectedAt = null
    record.authPrompt = null
    record.kickReason = null
    record.lastErrorText = null
    record.recentChats = []
    record.spawnCount = 0

    if (feed && wasActive) this.pushFeed({ kind: 'system', botId: record.id, text: `Бот ${record.name} отключён из панели` })
    if (emitUpdate) this.emit('bot:update', this.publicBot(record))
  }

  _attach(record, bot) {
    const current = () => record.bot === bot
    const client = bot._client
    let transferred = false
    if (client && typeof client.on === 'function') {
      // Vanilla clients announce their brand while the connection is still in
      // the configuration phase. Mineflayer only does it after login, so some
      // proxy anti-bot gates kick the bot for staying silent. Send it at the
      // same moment a vanilla client would.
      client.on('state', (state) => {
        if (!current() || state !== 'configuration') return
        this._sendConfigurationBrand(record, client)
      })
      // Follow the server's redirect to the actual game server.
      client.on('transfer', (packet) => {
        if (!current() || transferred) return
        transferred = true
        this._handleTransfer(record, bot, packet)
      })
    }

    bot.on('login', () => {
      if (!current()) return
      this.logger.info(`Бот «${record.name}» авторизован на сервере`)
      if (record.authPrompt) {
        record.authPrompt = null
        this.emit('bot:update', this.publicBot(record))
      }
    })

    bot.on('spawn', () => {
      if (!current()) return
      const firstSpawn = record.spawnCount === 0
      record.status = 'online'
      record.connectedAt = record.connectedAt || Date.now()
      record.error = null
      record.kickReason = null
      record.lastErrorText = null
      record.authPrompt = null
      record.spawnCount += 1
      if (firstSpawn) {
        this.logger.info(`Бот «${record.name}» в игре как ${bot.username}`)
        this.pushFeed({ kind: 'system', botId: record.id, text: `Бот ${record.name} в игре` })
      }
      this.emit('bot:update', this.publicBot(record))
    })

    bot.on('death', () => {
      if (!current()) return
      this.pushFeed({ kind: 'system', botId: record.id, text: 'Бот погиб и возрождается' })
    })

    bot.on('kicked', (reason) => {
      if (!current()) return
      record.kickReason = flattenReason(reason) || 'Кик с сервера'
      this.logger.warn(`Бот «${record.name}» исключён: ${record.kickReason}`)
    })

    bot.on('error', (error) => {
      if (!current()) return
      const raw = error?.message || String(error)
      this.logger.error(`Бот «${record.name}»: ${raw}`)
      const friendly = describeConnectionError(error)
      record.lastErrorText = friendly
      const now = Date.now()
      if (record.lastErrorFeed !== raw || now - record.lastErrorFeedAt > 5000) {
        record.lastErrorFeed = raw
        record.lastErrorFeedAt = now
        this.pushFeed({ kind: 'error', botId: record.id, text: friendly })
      }
      if (record.status !== 'offline' && record.error !== friendly) {
        record.error = friendly
        this.emit('bot:update', this.publicBot(record))
      }
    })

    bot.on('chat', (username, message) => {
      if (!current()) return
      const ts = Date.now()
      record.recentChats.push({ ts, variants: chatVariants(username, message) })
      if (record.recentChats.length > 20) record.recentChats.splice(0, record.recentChats.length - 20)
      this.pushFeed({ kind: 'chat', botId: record.id, author: username, text: message, ts })
    })

    bot.on('messagestr', (message, position) => {
      if (!current() || typeof message !== 'string' || !message.trim() || position === 'game_info') return
      const raw = message.trim()
      // Player chat can reach messagestr before Mineflayer emits the structured
      // chat event (our listener may be registered earlier than the internal
      // chat plugin). Decide on the next tick after both events had a chance.
      const timer = setTimeout(() => {
        if (!current()) return
        const now = Date.now()
        record.recentChats = record.recentChats.filter((entry) => now - entry.ts < 1500)
        if (record.recentChats.some((entry) => entry.variants.has(raw))) return
        this.pushFeed({ kind: 'system', botId: record.id, text: message })
      }, 30)
      timer.unref?.()
    })

    bot.on('end', (reason) => {
      if (!current()) return
      this._handleEnd(record, bot, reason)
    })
  }

  _sendConfigurationBrand(record, client) {
    try {
      if (typeof client.writeChannel !== 'function') return
      client.writeChannel('minecraft:brand', 'vanilla')
    } catch (error) {
      this.logger.debug(`Бот «${record.name}»: не удалось отправить бренд клиента в configuration: ${error.message}`)
    }
  }

  _handleTransfer(record, bot, packet) {
    const host = typeof packet?.host === 'string' ? packet.host.trim() : ''
    const port = Number.isInteger(packet?.port) ? packet.port : this.config.mcPort
    if (!host || host.length > 253 || !HOST_PATTERN.test(host) || port < 1 || port > 65535) {
      this.logger.warn(`Бот «${record.name}»: сервер прислал некорректное перенаправление (${host}:${port})`)
      return
    }
    const hops = (record.transferHops || 0) + 1
    if (hops > MAX_TRANSFERS) {
      record.kickReason = `Сервер ${hops} раз перенаправлял бота — цепочка перенаправлений прервана`
      this.logger.warn(`Бот «${record.name}»: ${record.kickReason}`)
      try {
        bot.quit('transfer.limit')
      } catch {
        try {
          bot.end('disconnect.quitting')
        } catch {
          // The socket may already be closed.
        }
      }
      return
    }
    this.logger.info(`Бот «${record.name}» перенаправлен сервером на ${host}:${port} (шаг ${hops})`)
    this.pushFeed({ kind: 'system', botId: record.id, text: `Сервер перенаправил бота на ${host}:${port}` })
    // Start the new connection before dropping the old socket: the old bot's
    // "end" event then no longer matches record.bot and is ignored.
    this._launch(record, { host, port, transferHops: hops })
    try {
      bot.quit('transfer')
    } catch {
      try {
        bot.end('disconnect.quitting')
      } catch {
        // The socket may already be closed.
      }
    }
  }

  // -------------------------------------------------------------------- reading

  require(id) {
    const record = this.bots.get(String(id ?? ''))
    if (!record) throw new AppError('Бот не найден', { status: 404, code: 'bot_not_found' })
    return record
  }

  get(id) {
    return this.bots.get(String(id ?? '')) || null
  }

  list() {
    return [...this.bots.values()]
  }

  listPublic() {
    return this.list().map((record) => this.publicBot(record))
  }

  publicBot(record) {
    const online = record.status === 'online' && record.bot
    return {
      id: record.id,
      name: record.name,
      host: record.host,
      port: record.port,
      username: record.username,
      auth: record.auth,
      version: record.version,
      status: record.status,
      error: record.error,
      authPrompt: record.authPrompt,
      createdAt: record.createdAt,
      connectedAt: record.connectedAt,
      mcUsername: record.bot?.username || null,
      stats: online ? this._statsFor(record) : null
    }
  }

  _statsFor(record) {
    const bot = record.bot
    if (!bot || !bot.entity) return null
    try {
      const position = bot.entity.position
      const now = Date.now()
      const connectedAt = record.connectedAt || now
      const ping = typeof bot.player?.ping === 'number' ? Math.round(bot.player.ping) : null
      const playerCount = Math.max(0, Object.keys(bot.players || {}).length - 1)
      return {
        health: round(Number(bot.health), 1),
        food: round(Number(bot.food), 1),
        level: bot.experience?.level ?? 0,
        xp: round(Number(bot.experience?.progress ?? 0), 3),
        position: { x: round(position.x, 2), y: round(position.y, 2), z: round(position.z, 2) },
        dimension: bot.game?.dimension ?? null,
        players: playerCount,
        ping,
        sessionSeconds: Math.max(0, Math.floor((now - connectedAt) / 1000))
      }
    } catch (error) {
      this.logger.debug(`Не удалось получить статистику «${record.name}»: ${error.message}`)
      return null
    }
  }

  // ----------------------------------------------------------------------- feed

  pushFeed(entry) {
    const bot = entry.botId ? this.bots.get(entry.botId) : null
    const item = {
      id: randomUUID(),
      ts: typeof entry.ts === 'number' ? entry.ts : Date.now(),
      kind: FEED_KINDS.has(entry.kind) ? entry.kind : 'system',
      text: String(entry.text ?? '').slice(0, MAX_FEED_TEXT),
      botId: entry.botId || null,
      botName: entry.botName || bot?.name || null,
      author: entry.author || null,
      ok: entry.ok === undefined ? undefined : Boolean(entry.ok)
    }
    this.feed.push(item)
    if (this.feed.length > this.config.feedLimit) this.feed.splice(0, this.feed.length - this.config.feedLimit)
    this.emit('feed', item)
    return item
  }

  getFeed() {
    return this.feed.slice()
  }

  // ---------------------------------------------------------------------- stats

  startStatsLoop() {
    if (this.statsTimer) return
    this.statsTimer = setInterval(() => {
      const payload = {}
      for (const record of this.bots.values()) {
        if (record.status !== 'online' || !record.bot) continue
        const stats = this._statsFor(record)
        if (stats) payload[record.id] = { stats, mcUsername: record.bot.username || null }
      }
      if (Object.keys(payload).length) this.emit('stats', payload)
    }, 1000)
    this.statsTimer.unref?.()
  }
}
