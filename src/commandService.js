import { AppError } from './errors.js'
import { classifyInput, normalizeActionParams, parseCommandInput } from './commandParser.js'

/**
 * Executes chat, server commands and plugin actions against online bots.
 * Every path resolves its target first, so "/stop" can reach a single bot or
 * the whole fleet without duplicating logic in the API layer.
 */
export class CommandService {
  constructor({ config, logger, bots, registry }) {
    this.config = config
    this.logger = logger
    this.bots = bots
    this.registry = registry
    this.services = null
  }

  setServices(services) {
    this.services = services
  }

  async executeInput({ target = 'all', input, source = 'web' }) {
    const intent = classifyInput(input)
    if (intent.type === 'chat') return this.sendChat(target, intent.text, { source })
    if (intent.type === 'server') return this.sendServerCommand(target, intent.text, { source })
    const parsed = parseCommandInput(intent.body, this.registry)
    return this._execute(parsed.command, { target, params: parsed.params, source, input: String(input).trim() })
  }

  async executeAction({ pluginId, command, target = 'all', params = {}, source = 'api' }) {
    const def = this.registry.resolveInPlugin(pluginId, command)
    if (!def) throw new AppError(`Действие «${pluginId}/${command}» не найдено`, { status: 404, code: 'action_not_found' })
    const normalized = normalizeActionParams(def, params)
    return this._execute(def, { target, params: normalized, source, input: def.usage })
  }

  async sendChat(target, message, { source = 'web' } = {}) {
    const text = typeof message === 'string' ? message.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
    if (!text) throw new AppError('Введите сообщение для чата', { code: 'empty_message' })
    if (text.length > this.config.mcChatLength) {
      throw new AppError(`Сообщение длиннее ${this.config.mcChatLength} символов — Minecraft его обрежет`, { code: 'message_too_long' })
    }
    const records = this._resolveOnline(target)
    const results = []
    for (const record of records) {
      const startedAt = Date.now()
      try {
        record.bot.chat(text)
        results.push({ botId: record.id, botName: record.name, ok: true, message: 'Отправлено в чат', durationMs: Date.now() - startedAt })
        this.bots.pushFeed({ kind: 'out', botId: record.id, text, source })
      } catch (error) {
        results.push({ botId: record.id, botName: record.name, ok: false, message: `Не удалось отправить: ${error.message}`, durationMs: Date.now() - startedAt })
      }
    }
    return { ok: results.every((item) => item.ok), kind: 'chat', text, results }
  }

  async sendServerCommand(target, command, { source = 'web' } = {}) {
    const text = typeof command === 'string' ? command.replace(/[\r\n]+/g, ' ').trim() : ''
    if (!text.startsWith('/')) throw new AppError('Серверная команда должна начинаться с «/»', { code: 'invalid_server_command' })
    if (text.length > this.config.mcChatLength) {
      throw new AppError(`Команда длиннее ${this.config.mcChatLength} символов`, { code: 'message_too_long' })
    }
    const records = this._resolveOnline(target)
    const results = []
    for (const record of records) {
      const startedAt = Date.now()
      try {
        record.bot.chat(text)
        results.push({ botId: record.id, botName: record.name, ok: true, message: 'Команда отправлена серверу', durationMs: Date.now() - startedAt })
        this.bots.pushFeed({ kind: 'out', botId: record.id, text, source })
      } catch (error) {
        results.push({ botId: record.id, botName: record.name, ok: false, message: `Не удалось отправить: ${error.message}`, durationMs: Date.now() - startedAt })
      }
    }
    return { ok: results.every((item) => item.ok), kind: 'server', text, results }
  }

  async _execute(def, { target, params, source, input }) {
    const records = this._resolveOnline(target)
    const results = []
    for (const record of records) {
      const startedAt = Date.now()
      try {
        const output = await def.run({
          bot: record.bot,
          botId: record.id,
          botName: record.name,
          args: params,
          services: this.services,
          logger: this.logger.child(`cmd:${def.name}`)
        })
        const message = typeof output === 'string' && output.trim() ? output.trim() : (output?.message ? String(output.message) : 'Готово')
        results.push({ botId: record.id, botName: record.name, ok: true, message, durationMs: Date.now() - startedAt })
        this.bots.pushFeed({ kind: 'action', botId: record.id, text: `${input} → ${message}`, ok: true, source })
      } catch (error) {
        const userMessage = error instanceof AppError ? error.message : 'Внутренняя ошибка команды'
        if (error instanceof AppError) this.logger.warn(`Команда ${def.pluginId}/${def.name} для «${record.name}»: ${error.message}`)
        else this.logger.error(`Ошибка команды ${def.pluginId}/${def.name} для «${record.name}»`, error)
        results.push({ botId: record.id, botName: record.name, ok: false, message: userMessage, durationMs: Date.now() - startedAt })
        this.bots.pushFeed({ kind: 'action', botId: record.id, text: `${input} → ошибка: ${userMessage}`, ok: false, source })
      }
    }
    return {
      ok: results.every((item) => item.ok),
      kind: 'command',
      pluginId: def.pluginId,
      command: def.name,
      results
    }
  }

  _resolveOnline(target) {
    const wanted = target === undefined || target === null || target === '' ? 'all' : String(target)
    if (wanted === 'all') {
      const online = this.bots.list().filter((record) => record.status === 'online' && record.bot?.entity)
      if (!online.length) throw new AppError('Нет ботов в сети. Подключите хотя бы одного или выберите другого бота', { status: 409, code: 'no_online_bots' })
      return online
    }
    const record = this.bots.require(wanted)
    if (record.status !== 'online' || !record.bot?.entity) {
      throw new AppError(`Бот «${record.name}» не в сети`, { status: 409, code: 'bot_offline' })
    }
    return [record]
  }

  helpText() {
    const lines = ['Команды панели (вводятся в верхней строке с «/»):']
    const commands = this.registry.publicCommands().filter((command) => !command.hidden)
    const groups = new Map()
    for (const command of commands) {
      if (!groups.has(command.pluginId)) groups.set(command.pluginId, [])
      groups.get(command.pluginId).push(command)
    }
    for (const [pluginId, list] of groups) {
      const plugin = this.services?.plugins?.plugins.find((item) => item.id === pluginId)
      lines.push('', `${plugin?.name || pluginId}:`)
      for (const command of list) lines.push(`  ${command.usage} — ${command.description}`)
    }
    lines.push(
      '',
      'Обычный текст без «/» уходит в общий чат.',
      '«//команда» отправляет серверную команду, например //list или //tp Steve 0 64 0.',
      '«/chat ...» отправляет остаток строки как есть: /chat /reg пароль — команда серверу, /chat привет — сообщение в чат.'
    )
    return lines.join('\n')
  }
}
