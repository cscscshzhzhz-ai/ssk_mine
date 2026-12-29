import pathfinderPkg from 'mineflayer-pathfinder'
import { CommandError } from './errors.js'

const { pathfinder, Movements } = pathfinderPkg
const READY = Symbol('botfabrik.pathfinderReady')

/** Loads pathfinder once and gives every movement-based plugin shared settings. */
export function ensurePathfinder(bot) {
  if (!bot.pathfinder) bot.loadPlugin(pathfinder)
  if (!bot.pathfinder) throw new CommandError('Pathfinder ещё не инициализирован — бот не в сети')
  if (!bot[READY]) {
    const movements = new Movements(bot)
    movements.canDig = true
    bot.pathfinder.setMovements(movements)
    bot[READY] = true
  }
  return bot.pathfinder
}

export function pathError(error, fallback = 'Не удалось построить путь') {
  if (error instanceof CommandError) return error
  switch (error?.name) {
    case 'NoPath':
      return new CommandError('Путь не найден: цель недостижима или чанки ещё не загружены')
    case 'Timeout':
      return new CommandError('Поиск пути занял слишком много времени')
    case 'GoalChanged':
    case 'PathStopped':
      return new CommandError('Движение было остановлено другой командой')
    default:
      return new CommandError(`${fallback}: ${error?.message || 'неизвестная ошибка'}`)
  }
}

export function normalizeBlockName(name) {
  return String(name ?? '').trim().toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_')
}

export function normalizeItemName(name) {
  return String(name ?? '').trim().toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_')
}

function distanceTo(bot, entity) {
  return entity?.position && bot.entity?.position ? entity.position.distanceTo(bot.entity.position) : Number.POSITIVE_INFINITY
}

export function findPlayerEntity(bot, playerName) {
  const wanted = String(playerName ?? '').trim()
  if (!wanted) throw new CommandError('Укажите имя игрока')
  if (wanted.toLowerCase() === String(bot.username).toLowerCase()) {
    throw new CommandError('Это имя принадлежит самому боту')
  }
  const key = Object.keys(bot.players || {}).find((name) => name.toLowerCase() === wanted.toLowerCase())
  const player = key ? bot.players[key] : null
  if (!player?.entity) throw new CommandError(`Игрок «${wanted}» не виден боту`)
  return player.entity
}

export function nearestPlayerEntity(bot) {
  const players = Object.values(bot.players || {})
    .filter((player) => player.entity && player.username !== bot.username)
    .sort((a, b) => distanceTo(bot, a.entity) - distanceTo(bot, b.entity))
  if (!players.length) throw new CommandError('Рядом нет видимых игроков')
  return players[0].entity
}

export function describeEntity(entity) {
  return entity?.username || entity?.name || 'цель'
}

export function round(value, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function formatPosition(position) {
  if (!position) return '—'
  return `${Math.floor(position.x)} ${Math.floor(position.y)} ${Math.floor(position.z)}`
}

/**
 * Text of a chat component. Handles both JSON components (1.20 and older) and
 * NBT-encoded components, which newer protocols use for kick reasons: NBT
 * tags look like { type: 'compound', value: { text: { type: 'string', value: '…' } } }.
 */
function chatComponentText(value, depth) {
  if (value === null || value === undefined || depth > 16) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map((part) => chatComponentText(part, depth + 1)).join('')
  if (typeof value !== 'object') return ''

  // NBT tag wrapper. Only string/compound/list carry displayable text.
  if (typeof value.type === 'string' && Object.prototype.hasOwnProperty.call(value, 'value')) {
    if (value.type === 'string') return String(value.value ?? '')
    if (value.type === 'compound' || value.type === 'list') return chatComponentText(value.value, depth + 1)
    return ''
  }

  // JSON component or NBT compound mapping keyed by component field names.
  let text = ''
  if (Object.prototype.hasOwnProperty.call(value, 'text')) text += chatComponentText(value.text, depth + 1)
  else if (Object.prototype.hasOwnProperty.call(value, 'translate')) text += chatComponentText(value.translate, depth + 1)
  else if (Object.prototype.hasOwnProperty.call(value, '')) text += chatComponentText(value[''], depth + 1)
  if (Object.prototype.hasOwnProperty.call(value, 'with')) text += chatComponentText(value.with, depth + 1)
  if (Object.prototype.hasOwnProperty.call(value, 'extra')) text += chatComponentText(value.extra, depth + 1)
  return text
}

/** Flattens a kick reason: a string, JSON/NBT chat component, or array of them. */
export function flattenReason(value, depth = 0) {
  if (value === null || value === undefined || depth > 12) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
      try {
        return flattenReason(JSON.parse(trimmed), depth + 1)
      } catch {
        return trimmed.replace(/\s+/g, ' ')
      }
    }
    return trimmed.replace(/\s+/g, ' ')
  }
  if (typeof value === 'object') return chatComponentText(value, 0).replace(/\s+/g, ' ').trim()
  return String(value)
}

const END_REASON_LABELS = {
  socketClosed: 'Соединение закрыто',
  'disconnect.quitting': 'Бот отключился',
  'disconnect.timeout': 'Таймаут соединения',
  'disconnect.generic': 'Сервер разорвал соединение',
  'disconnect.kicked': 'Бот исключён с сервера',
  'disconnect.spam': 'Сервер счёл чат спамом',
  'disconnect.duplicate_login': 'Вход с этого аккаунта выполнен в другом месте',
  'disconnect.loginFailed': 'Ошибка входа на сервер',
  ECONNREFUSED: 'Сервер недоступен: соединение отклонено',
  ENOTFOUND: 'Сервер не найден: проверьте адрес',
  ETIMEDOUT: 'Сервер не отвечает'
}

export function describeConnectionError(error) {
  const code = error?.code
  if (code && END_REASON_LABELS[code]) return END_REASON_LABELS[code]
  const message = String(error?.message || '')
  if (message.includes('ECONNREFUSED')) return END_REASON_LABELS.ECONNREFUSED
  if (message.includes('ENOTFOUND')) return END_REASON_LABELS.ENOTFOUND
  if (message.includes('ETIMEDOUT') || message.toLowerCase().includes('timed out')) return END_REASON_LABELS.ETIMEDOUT
  if (message.includes('unsupported version') || message.includes('not supported')) return `Версия не поддерживается: ${message}`
  return message || 'Ошибка подключения'
}

export function describeEndReason(reason) {
  if (reason === null || reason === undefined || reason === '') return null
  if (typeof reason === 'string' && END_REASON_LABELS[reason]) return END_REASON_LABELS[reason]
  return flattenReason(reason) || null
}
