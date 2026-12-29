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

/** Flattens a kick reason, which can be a string, JSON chat component, or array. */
export function flattenReason(value, depth = 0) {
  if (value === null || value === undefined || depth > 12) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
      try {
        return flattenReason(JSON.parse(trimmed), depth + 1)
      } catch {
        return trimmed
      }
    }
    return trimmed
  }
  if (Array.isArray(value)) return value.map((part) => flattenReason(part, depth + 1)).join('')
  if (typeof value === 'object') {
    let text = ''
    if (typeof value.text === 'string') text += value.text
    else if (typeof value.translate === 'string') text += value.translate
    else if (typeof value[''] === 'string') text += value['']
    if (Array.isArray(value.with)) text += value.with.map((part) => flattenReason(part, depth + 1)).join('')
    if (Array.isArray(value.extra)) text += value.extra.map((part) => flattenReason(part, depth + 1)).join('')
    return text
  }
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
