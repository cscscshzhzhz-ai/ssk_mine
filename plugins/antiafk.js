import pathfinderPkg from 'mineflayer-pathfinder'
import { ensurePathfinder } from '../src/botUtils.js'

const { goals } = pathfinderPkg

const MIN_DELAY_MS = 1000
const MAX_DELAY_MS = 60_000
const states = new Map()

function getState(bot) {
  let state = states.get(bot)
  if (!state) {
    state = {
      enabled: false,
      timer: null,
      running: false,
      anchor: null,
      away: false,
      radius: 3,
      excursions: 0,
      returns: 0
    }
    states.set(bot, state)
  }
  return state
}

function clearTimer(state) {
  if (state.timer) clearTimeout(state.timer)
  state.timer = null
}

function randomDelay() {
  return MIN_DELAY_MS + Math.floor(Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS + 1))
}

function randomOffset(radius) {
  const limit = Math.max(1, Math.round(radius))
  let dx = 0
  let dz = 0
  while (dx === 0 && dz === 0) {
    dx = Math.floor(Math.random() * (2 * limit + 1)) - limit
    dz = Math.floor(Math.random() * (2 * limit + 1)) - limit
  }
  return { dx, dz }
}

function schedule(bot, state, delay = randomDelay()) {
  clearTimer(state)
  if (!state.enabled) return
  state.timer = setTimeout(() => {
    state.timer = null
    void tick(bot, state)
  }, delay)
  state.timer.unref?.()
}

function statusText(state) {
  if (!state.enabled) return 'Анти-АФК выключен'
  return `Анти-АФК включён: радиус ${state.radius} бл., интервал 1–60 с, шагов туда ${state.excursions}, обратно ${state.returns}`
}

/**
 * One anti-AFK beat: either step a short distance away from the anchor or
 * return to it. The next beat always compensates the previous move, so the
 * bot ends up where it started. A random 1–60 s timeout separates the beats.
 */
async function tick(bot, state) {
  if (!state.enabled || state.running) return
  state.running = true
  try {
    if (!bot.entity) return
    const pathfinder = ensurePathfinder(bot)
    // Some other command is moving the bot right now — do not interfere.
    if (pathfinder.goal) return
    const current = bot.entity.position
    if (!state.anchor || current.distanceTo(state.anchor) > state.radius + 2.5) {
      // The bot was moved by a command or knocked back: make the new spot home.
      state.anchor = current.clone()
      state.away = false
    }

    if (state.away) {
      await pathfinder.goto(new goals.GoalNear(state.anchor.x, state.anchor.y, state.anchor.z, 0.5))
      state.away = false
      state.returns += 1
    } else {
      const { dx, dz } = randomOffset(state.radius)
      const x = Math.floor(state.anchor.x) + dx
      const y = Math.floor(state.anchor.y)
      const z = Math.floor(state.anchor.z) + dz
      await pathfinder.goto(new goals.GoalNear(x, y, z, 0.5))
      state.away = true
      state.excursions += 1
    }
  } catch {
    // No path or a competing goal: simply try again after the next delay.
  } finally {
    state.running = false
    if (state.enabled) schedule(bot, state)
  }
}

function enable(bot, state, radius) {
  state.radius = radius
  if (state.enabled) return `Анти-АФК уже включён (радиус ${state.radius} бл.)`
  state.enabled = true
  state.anchor = bot.entity.position.clone()
  state.away = false
  state.excursions = 0
  state.returns = 0
  schedule(bot, state)
  return `Анти-АФК включён: случайный шаг в радиусе ${radius} бл. каждые 1–60 с, следующий шаг возвращает в исходную точку`
}

function disable(state) {
  state.enabled = false
  clearTimer(state)
  state.away = false
  state.anchor = null
  return 'Анти-АФК выключен'
}

export default {
  id: 'antiafk',
  name: 'Анти-АФК',
  version: '1.0.0',
  order: 25,
  author: 'BotFabrik',
  dependsOn: ['movement'],
  description: 'Случайные короткие прогулки каждые 1–60 секунд с возвратом в исходную точку.',
  commands: {
    antiafk: {
      description: 'Включить, выключить или проверить анти-АФК; бот ходит недалеко и возвращается назад',
      aliases: ['afk'],
      params: [
        {
          name: 'state',
          type: 'select',
          label: 'Режим',
          default: 'toggle',
          options: [
            { value: 'toggle', label: 'Переключить' },
            { value: 'on', label: 'Включить' },
            { value: 'off', label: 'Выключить' },
            { value: 'status', label: 'Статус' }
          ]
        },
        { name: 'radius', type: 'number', label: 'Радиус движения', default: 3, min: 1, max: 6, placeholder: '3' }
      ],
      run({ bot, args }) {
        const state = getState(bot)
        if (args.state === 'status') return statusText(state)
        if (args.state === 'on') return enable(bot, state, args.radius)
        if (args.state === 'off') return disable(state)
        return state.enabled ? disable(state) : enable(bot, state, args.radius)
      }
    }
  },
  setup(ctx) {
    const state = getState(ctx.bot)
    ctx.onCleanup(() => {
      state.enabled = false
      clearTimer(state)
      states.delete(ctx.bot)
    })
  }
}
