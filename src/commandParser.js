import { CommandError } from './errors.js'

const TRUE_WORDS = new Set(['true', '1', 'yes', 'on', 'да', 'вкл', 'включить'])
const FALSE_WORDS = new Set(['false', '0', 'no', 'off', 'нет', 'выкл', 'выключить'])

/**
 * Splits a top-bar input into one of three intents:
 *   "text"       -> public chat
 *   "/command"   -> plugin command
 *   "//command"  -> raw server command (one slash is removed)
 *   "/chat ..."  -> the rest goes to the server verbatim: a chat message, or
 *                   a server command when it starts with "/" (e.g. /chat /tp 1 2 3)
 */
export function classifyInput(input) {
  const raw = String(input ?? '').trim()
  if (!raw) throw new CommandError('Введите сообщение или команду')
  if (raw.startsWith('/chat') && (raw.length === 5 || /\s/.test(raw[5]))) {
    const rest = raw.slice(5).trim()
    if (!rest) throw new CommandError('После /chat напишите сообщение или команду. Например: /chat /reg пароль или /chat привет')
    return rest.startsWith('/') ? { type: 'server', text: rest } : { type: 'chat', text: rest }
  }
  if (raw.startsWith('//')) {
    const text = raw.slice(1)
    if (text.length < 2) throw new CommandError('Пустая серверная команда')
    return { type: 'server', text }
  }
  if (raw.startsWith('/')) {
    const body = raw.slice(1).trim()
    if (!body) throw new CommandError('Пустая команда. Например: /help или /goto 0 64 0')
    return { type: 'command', body }
  }
  return { type: 'chat', text: raw }
}

/** Tokenizer with single/double quotes and backslash escapes inside quotes. */
export function tokenize(body) {
  const tokens = []
  let current = ''
  let quote = null
  let started = false

  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]
    if (quote) {
      if (char === quote) {
        quote = null
      } else if (char === '\\' && index + 1 < body.length && (body[index + 1] === quote || body[index + 1] === '\\')) {
        index += 1
        current += body[index]
      } else {
        current += char
      }
    } else if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (/\s/.test(char)) {
      if (started) {
        tokens.push(current)
        current = ''
        started = false
      }
    } else {
      current += char
      started = true
    }
  }

  if (quote) throw new CommandError('Незакрытая кавычка в команде')
  if (started) tokens.push(current)
  return tokens
}

export function coerceValue(param, value, { fromString = true } = {}) {
  const label = param.label || param.name
  const missing = value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

  if (missing) {
    if (param.default !== undefined) return param.default
    if (param.required) throw new CommandError(`Не хватает параметра «${label}»`)
    return undefined
  }

  switch (param.type) {
    case 'string':
      return String(value).trim()
    case 'number':
    case 'integer': {
      const normalized = fromString && typeof value === 'string' ? value.trim().replace(',', '.') : value
      const parsed = typeof normalized === 'number' ? normalized : Number(normalized)
      if (!Number.isFinite(parsed)) throw new CommandError(`Параметр «${label}» должен быть числом`)
      if (param.type === 'integer' && !Number.isInteger(parsed)) throw new CommandError(`Параметр «${label}» должен быть целым числом`)
      if (param.min !== undefined && parsed < param.min) throw new CommandError(`Параметр «${label}» не может быть меньше ${param.min}`)
      if (param.max !== undefined && parsed > param.max) throw new CommandError(`Параметр «${label}» не может быть больше ${param.max}`)
      return parsed
    }
    case 'boolean':
      if (typeof value === 'boolean') return value
      if (typeof value === 'number') return value !== 0
      if (fromString) {
        const word = String(value).trim().toLowerCase()
        if (TRUE_WORDS.has(word)) return true
        if (FALSE_WORDS.has(word)) return false
      }
      throw new CommandError(`Параметр «${label}» должен быть true/false (да/нет)`)
    case 'select': {
      const word = String(value).trim()
      const found = param.options.find((option) => option.value === word) || param.options.find((option) => option.label.toLowerCase() === word.toLowerCase())
      if (!found) throw new CommandError(`Параметр «${label}» должен быть одним из: ${param.options.map((option) => option.value).join(', ')}`)
      return found.value
    }
    default:
      return value
  }
}

function coercePositional(command, tokens) {
  if (tokens.length > command.params.length) {
    throw new CommandError(`Лишние аргументы. Использование: ${command.usage}`)
  }
  const params = {}
  command.params.forEach((param, index) => {
    const value = coerceValue(param, tokens[index])
    if (value !== undefined) params[param.name] = value
  })
  return params
}

export function parseCommandInput(body, registry) {
  const raw = String(body ?? '').trim()
  if (!raw) throw new CommandError('Пустая команда')
  const head = raw.match(/^\S+/)[0]
  const def = registry.resolve(head)
  if (!def) throw new CommandError(`Команда «/${head}» не найдена. Введите /help, чтобы увидеть список`)

  // Commands marked with rest=true take the whole remainder of the line as one
  // parameter. This lets /auto accept "/come Sells, /come Sells2" without
  // quoting every step, while the tokenizer still handles ordinary commands.
  if (def.rest) {
    const rest = raw.slice(head.length).trim()
    const params = {}
    if (def.params.length === 1) {
      const value = coerceValue(def.params[0], rest)
      if (value !== undefined) params[def.params[0].name] = value
    } else if (rest) {
      throw new CommandError(`Лишние аргументы. Использование: ${def.usage}`)
    }
    return { command: def, params }
  }

  const tokens = tokenize(raw)
  return { command: def, params: coercePositional(def, tokens.slice(1)) }
}

/** Validates params that arrive from the web UI or REST API as a JSON object. */
export function normalizeActionParams(command, rawParams = {}) {
  if (rawParams === null || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    throw new CommandError('params должен быть объектом с параметрами команды')
  }
  const allowed = new Set(command.params.map((param) => param.name))
  const unknown = Object.keys(rawParams).filter((key) => !allowed.has(key))
  if (unknown.length) throw new CommandError(`Неизвестные параметры: ${unknown.join(', ')}. Использование: ${command.usage}`)
  const params = {}
  for (const param of command.params) {
    const value = coerceValue(param, rawParams[param.name], { fromString: true })
    if (value !== undefined) params[param.name] = value
  }
  return params
}
