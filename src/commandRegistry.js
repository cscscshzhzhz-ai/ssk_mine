const PARAM_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'select'])
const NAME_PATTERN = /^[a-z][a-z0-9:_-]{0,31}$/

export function normalizeCommandName(name) {
  const key = String(name ?? '').trim().replace(/^\/+/, '').toLowerCase()
  if (!NAME_PATTERN.test(key)) {
    throw new Error(`Недопустимое имя команды «${name}»: используйте a-z, 0-9, «_», «-» и «:», первая буква должна быть латинской`)
  }
  return key
}

function normalizeOptions(param, commandName) {
  const source = Array.isArray(param.options) ? param.options : []
  if (!source.length) throw new Error(`Параметр «${param.name}» команды /${commandName} типа select должен иметь options`)
  return source.map((option) => {
    if (option && typeof option === 'object') {
      return { value: String(option.value), label: option.label ? String(option.label) : String(option.value) }
    }
    return { value: String(option), label: String(option) }
  })
}

function normalizeParam(param, commandName) {
  if (!param || typeof param !== 'object') throw new Error(`Некорректное описание параметра команды /${commandName}`)
  const name = String(param.name ?? '').trim()
  if (!/^[a-z][a-zA-Z0-9_]*$/.test(name)) throw new Error(`Недопустимое имя параметра «${param.name}» команды /${commandName}`)
  const type = String(param.type || 'string').toLowerCase()
  if (!PARAM_TYPES.has(type)) throw new Error(`Неизвестный тип параметра «${type}» команды /${commandName}`)
  const normalized = {
    name,
    type,
    label: param.label ? String(param.label) : name,
    description: param.description ? String(param.description) : '',
    placeholder: param.placeholder ? String(param.placeholder) : '',
    required: param.required === undefined ? param.default === undefined : Boolean(param.required),
    default: param.default
  }
  if (type === 'select') {
    normalized.options = normalizeOptions(param, commandName)
    if (normalized.default !== undefined && !normalized.options.some((option) => option.value === String(normalized.default))) {
      throw new Error(`Значение по умолчанию параметра «${name}» команды /${commandName} отсутствует в options`)
    }
  }
  for (const bound of ['min', 'max']) {
    if (typeof param[bound] === 'number' && Number.isFinite(param[bound])) normalized[bound] = param[bound]
  }
  if (normalized.min !== undefined && normalized.max !== undefined && normalized.min > normalized.max) {
    throw new Error(`min больше max у параметра «${name}» команды /${commandName}`)
  }
  return normalized
}

export function usageOf(command) {
  const parts = command.params.map((param) => param.required ? `<${param.name}>` : `[${param.name}]`)
  return `/${command.name}${parts.length ? ` ${parts.join(' ')}` : ''}`
}

/**
 * In-memory registry shared by plugins and the web panel. Registration of a
 * whole plugin is transactional: a duplicate command or alias rolls it back.
 */
export class CommandRegistry {
  constructor(logger) {
    this.logger = logger
    this.commands = new Map()
    this.aliases = new Map()
  }

  _keys() {
    return [...this.commands.keys(), ...this.aliases.keys()]
  }

  registerPlugin(plugin) {
    if (!plugin.commands || typeof plugin.commands !== 'object' || Array.isArray(plugin.commands)) {
      if (plugin.commands !== undefined) throw new Error('commands должен быть объектом { имяКоманды: описание }')
    }
    const entries = Object.entries(plugin.commands || {})
    const reserved = new Set(this._keys())
    const staged = []

    for (const [rawName, rawDef] of entries) {
      const name = normalizeCommandName(rawName)
      if (!rawDef || typeof rawDef !== 'object' || typeof rawDef.run !== 'function') {
        throw new Error(`Команда /${name} плагина ${plugin.id} должна содержать функцию run()`)
      }
      const rawAliases = rawDef.aliases === undefined ? [] : (Array.isArray(rawDef.aliases) ? rawDef.aliases : [rawDef.aliases])
      const aliases = [...new Set(rawAliases.map(normalizeCommandName))]
      if (aliases.includes(name)) throw new Error(`Команда /${name} плагина ${plugin.id} не может быть своим алиасом`)
      const rawParams = rawDef.params === undefined ? [] : rawDef.params
      if (!Array.isArray(rawParams)) throw new Error(`params команды /${name} должен быть массивом`)
      const params = rawParams.map((param) => normalizeParam(param, name))
      const parameterNames = new Set()
      for (const param of params) {
        if (parameterNames.has(param.name)) throw new Error(`Параметр «${param.name}» повторяется в команде /${name}`)
        parameterNames.add(param.name)
      }
      const rest = Boolean(rawDef.rest)
      if (rest && params.length > 1) {
        throw new Error(`Команда /${name} с rest=true может иметь не более одного параметра`)
      }

      for (const key of [name, ...aliases]) {
        if (reserved.has(key)) throw new Error(`Команда или алиас /${key} из плагина ${plugin.id} уже заняты`)
        reserved.add(key)
      }

      const command = {
        name,
        pluginId: plugin.id,
        aliases,
        description: rawDef.description ? String(rawDef.description) : String(rawDef.summary || 'Без описания'),
        hidden: Boolean(rawDef.hidden),
        rest,
        params,
        run: rawDef.run
      }
      command.usage = rawDef.usage ? String(rawDef.usage) : usageOf(command)
      staged.push(command)
    }

    for (const command of staged) {
      this.commands.set(command.name, command)
      for (const alias of command.aliases) this.aliases.set(alias, command)
    }
    if (entries.length && this.logger) this.logger.debug(`Плагин ${plugin.id}: зарегистрировано команд ${entries.length}`)
  }

  unregisterPlugin(pluginId) {
    for (const [name, command] of this.commands) {
      if (command.pluginId !== pluginId) continue
      this.commands.delete(name)
      for (const alias of command.aliases) this.aliases.delete(alias)
    }
  }

  resolve(name) {
    const key = String(name ?? '').trim().replace(/^\/+/, '').toLowerCase()
    return this.commands.get(key) || this.aliases.get(key) || null
  }

  resolveInPlugin(pluginId, name) {
    const command = this.resolve(name)
    return command && command.pluginId === pluginId ? command : null
  }

  publicCommands(pluginId = null) {
    return [...this.commands.values()]
      .filter((command) => pluginId === null || command.pluginId === pluginId)
      .map((command) => ({
        name: command.name,
        pluginId: command.pluginId,
        aliases: command.aliases,
        description: command.description,
        usage: command.usage,
        hidden: command.hidden,
        rest: command.rest,
        params: command.params
      }))
  }
}
