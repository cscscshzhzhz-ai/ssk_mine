import pathfinderPkg from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
import { CommandError } from '../src/errors.js'
import { describeEntity, ensurePathfinder, findPlayerEntity, nearestPlayerEntity, pathError } from '../src/botUtils.js'

const { goals } = pathfinderPkg

async function travel(bot, goal, fallback) {
  ensurePathfinder(bot)
  try {
    await bot.pathfinder.goto(goal)
  } catch (error) {
    throw pathError(error, fallback)
  }
}

export default {
  id: 'movement',
  name: 'Движение',
  version: '1.0.0',
  order: 20,
  author: 'BotFabrik',
  description: 'Ходьба и перемещение: точка на карте, следование, подход к игроку, случайная прогулка.',
  commands: {
    goto: {
      description: 'Идти к координатам (X Y Z), range — допустимое отклонение в блоках',
      aliases: ['go', 'togo'],
      params: [
        { name: 'x', type: 'number', label: 'X', placeholder: '0' },
        { name: 'y', type: 'number', label: 'Y', placeholder: '64' },
        { name: 'z', type: 'number', label: 'Z', placeholder: '0' },
        { name: 'range', type: 'number', label: 'Допуск', default: 1, min: 0, max: 16, placeholder: '1' }
      ],
      async run({ bot, args }) {
        await travel(bot, new goals.GoalNear(args.x, args.y, args.z, args.range), 'Не удалось дойти до точки')
        return `Прибыл в точку ${Math.floor(args.x)} ${Math.floor(args.y)} ${Math.floor(args.z)}`
      }
    },
    come: {
      description: 'Подойти к игроку; без имени — к ближайшему видимому игроку',
      aliases: ['here'],
      params: [
        { name: 'player', type: 'string', label: 'Игрок', required: false, placeholder: 'Steve' }
      ],
      async run({ bot, args }) {
        const entity = args.player ? findPlayerEntity(bot, args.player) : nearestPlayerEntity(bot)
        const target = entity.position
        await travel(bot, new goals.GoalNear(target.x, target.y, target.z, 2), 'Не удалось подойти к игроку')
        return `Подошёл к игроку ${describeEntity(entity)}`
      }
    },
    follow: {
      description: 'Следовать за игроком, пока не будет команды /stop',
      params: [
        { name: 'player', type: 'string', label: 'Игрок', placeholder: 'Steve' },
        { name: 'distance', type: 'number', label: 'Дистанция', default: 3, min: 1, max: 32, placeholder: '3' }
      ],
      run({ bot, args }) {
        const entity = findPlayerEntity(bot, args.player)
        ensurePathfinder(bot)
        bot.pathfinder.setGoal(new goals.GoalFollow(entity, args.distance), true)
        return `Следую за игроком ${describeEntity(entity)} на дистанции ${args.distance}`
      }
    },
    wander: {
      description: 'Пойти в случайную точку рядом с ботом',
      params: [
        { name: 'radius', type: 'number', label: 'Радиус', default: 12, min: 2, max: 64, placeholder: '12' }
      ],
      async run({ bot, args }) {
        const angle = Math.random() * Math.PI * 2
        const distance = args.radius * (0.4 + Math.random() * 0.6)
        const position = bot.entity.position
        const x = Math.floor(position.x + Math.cos(angle) * distance)
        const z = Math.floor(position.z + Math.sin(angle) * distance)
        await travel(bot, new goals.GoalXZ(x, z), 'Не удалось достроить маршрут прогулки')
        return `Прогулка завершена: ${x} ${z}`
      }
    },
    stop: {
      description: 'Остановить движение, бой и удержание клавиш',
      aliases: ['halt'],
      params: [],
      run({ bot }) {
        ensurePathfinder(bot)
        if (bot.pvp?.target) bot.pvp.forceStop()
        bot.pathfinder.setGoal(null)
        bot.clearControlStates()
        return 'Движение и бой остановлены'
      }
    },
    jump: {
      description: 'Прыгнуть',
      params: [],
      run({ bot }) {
        bot.setControlState('jump', true)
        setTimeout(() => {
          try {
            bot.setControlState('jump', false)
          } catch {
            // The bot could disconnect while it is in the air.
          }
        }, 350).unref?.()
        return 'Прыжок'
      }
    },
    sneak: {
      description: 'Переключить приседание',
      params: [],
      run({ bot }) {
        const next = !bot.getControlState('sneak')
        bot.setControlState('sneak', next)
        return next ? 'Бот присел' : 'Бот встал'
      }
    },
    look: {
      description: 'Посмотреть на точку с координатами X Y Z',
      params: [
        { name: 'x', type: 'number', label: 'X', placeholder: '0' },
        { name: 'y', type: 'number', label: 'Y', placeholder: '64' },
        { name: 'z', type: 'number', label: 'Z', placeholder: '0' }
      ],
      async run({ bot, args }) {
        try {
          await bot.lookAt(new Vec3(args.x, args.y, args.z), true)
        } catch (error) {
          throw new CommandError(`Не удалось повернуть взгляд: ${error.message}`)
        }
        return `Смотрю на ${args.x} ${args.y} ${args.z}`
      }
    },
    look_player: {
      description: 'Посмотреть на игрока',
      params: [
        { name: 'player', type: 'string', label: 'Игрок', placeholder: 'Steve' }
      ],
      async run({ bot, args }) {
        const entity = findPlayerEntity(bot, args.player)
        try {
          await bot.lookAt(entity.position.offset(0, 1.6, 0), true)
        } catch (error) {
          throw new CommandError(`Не удалось повернуть взгляд: ${error.message}`)
        }
        return `Смотрю на игрока ${describeEntity(entity)}`
      }
    }
  },
  setup(ctx) {
    const pathfinder = ensurePathfinder(ctx.bot)
    ctx.onCleanup(() => {
      if (ctx.bot.pvp?.target) ctx.bot.pvp.forceStop()
      else pathfinder.setGoal(null)
      ctx.bot.clearControlStates()
    })
  },
  web: {
    widget: {
      label: 'Маршрут',
      endpoint: '/api/plugins/movement/widget'
    },
    routes(router, services) {
      router.get('/widget', (req, res) => {
        const record = services.bots.get(String(req.query.botId || ''))
        const bot = record?.status === 'online' ? record.bot : null
        if (!bot?.pathfinder) return res.json({ items: [{ label: 'Движение', value: '—' }] })
        const pathfinder = bot.pathfinder
        let status = 'На месте'
        if (pathfinder.isMining()) status = 'Копает'
        else if (pathfinder.isBuilding()) status = 'Строит'
        else if (pathfinder.isMoving()) status = 'В пути'
        return res.json({ items: [{ label: 'Движение', value: status }] })
      })
    }
  }
}
