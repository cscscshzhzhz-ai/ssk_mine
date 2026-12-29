import pvpPkg from 'mineflayer-pvp'
import { CommandError } from '../src/errors.js'
import { describeEntity, ensurePathfinder, findPlayerEntity } from '../src/botUtils.js'

const { plugin: pvpPlugin } = pvpPkg

const HOSTILE_NAMES = new Set([
  'zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'wither_skeleton',
  'creeper', 'spider', 'cave_spider', 'enderman', 'endermite', 'witch', 'slime', 'magma_cube',
  'phantom', 'pillager', 'vindicator', 'evoker', 'ravager', 'vex', 'blaze', 'ghast', 'piglin',
  'piglin_brute', 'zombified_piglin', 'zoglin', 'hoglin', 'breeze', 'guardian', 'elder_guardian',
  'shulker', 'silverfish', 'warden', 'wither', 'ender_dragon'
])

function isHostile(entity) {
  const kind = String(entity?.kind || '').toLowerCase()
  return kind.includes('hostile') || entity?.type === 'hostile' || HOSTILE_NAMES.has(String(entity?.name || '').toLowerCase())
}

function findTarget(bot, target, radius) {
  const origin = bot.entity.position
  const within = (entity) => entity !== bot.entity && entity.position && entity.position.distanceTo(origin) <= radius
  if (target) {
    const wanted = String(target).trim().toLowerCase()
    const entity = bot.nearestEntity((candidate) => within(candidate) && (
      String(candidate.username || '').toLowerCase() === wanted || String(candidate.name || '').toLowerCase() === wanted
    ))
    if (!entity) throw new CommandError(`Цель «${target}» не найдена в радиусе ${radius} блоков`)
    return entity
  }
  const hostile = bot.nearestEntity((candidate) => within(candidate) && isHostile(candidate))
  if (!hostile) throw new CommandError(`Враждебных мобов в радиусе ${radius} блоков нет`)
  return hostile
}

async function startAttack(bot, entity) {
  if (!bot.pvp) throw new CommandError('PvP-плагин не загружен')
  try {
    await bot.pvp.attack(entity)
  } catch (error) {
    throw new CommandError(`Не удалось начать бой: ${error.message}`)
  }
}

export default {
  id: 'combat',
  name: 'Бой',
  version: '1.0.0',
  order: 50,
  author: 'BotFabrik',
  dependsOn: ['movement'],
  description: 'Атака враждебных мобов и игроков с преследованием через mineflayer-pvp.',
  commands: {
    attack: {
      description: 'Атаковать ближайшего враждебного моба или указанную цель',
      params: [
        { name: 'target', type: 'string', label: 'Цель (игрок или моб)', required: false, placeholder: 'zombie' },
        { name: 'radius', type: 'number', label: 'Радиус поиска', default: 24, min: 2, max: 96, placeholder: '24' }
      ],
      async run({ bot, args }) {
        const entity = findTarget(bot, args.target, args.radius)
        await startAttack(bot, entity)
        return `Атака цели: ${describeEntity(entity)}`
      }
    },
    pvp: {
      description: 'Атаковать игрока по имени',
      params: [
        { name: 'player', type: 'string', label: 'Игрок', placeholder: 'Steve' }
      ],
      async run({ bot, args }) {
        const entity = findPlayerEntity(bot, args.player)
        await startAttack(bot, entity)
        return `Атака игрока: ${describeEntity(entity)}`
      }
    },
    stop_attack: {
      description: 'Прекратить бой и остановить движение',
      aliases: ['peace'],
      params: [],
      run({ bot }) {
        ensurePathfinder(bot)
        if (bot.pvp?.target) bot.pvp.forceStop()
        bot.pathfinder.setGoal(null)
        bot.clearControlStates()
        return 'Бой остановлен'
      }
    }
  },
  setup(ctx) {
    ensurePathfinder(ctx.bot)
    if (!ctx.bot.pvp) ctx.bot.loadPlugin(pvpPlugin)
    ctx.onCleanup(() => {
      try {
        ctx.bot.pvp?.forceStop?.()
      } catch {
        // The bot may already be gone.
      }
    })
  },
  web: {
    widget: {
      label: 'Бой',
      endpoint: '/api/plugins/combat/widget'
    },
    routes(router, services) {
      router.get('/widget', (req, res) => {
        const record = services.bots.get(String(req.query.botId || ''))
        const bot = record?.status === 'online' ? record.bot : null
        const target = bot?.pvp?.target
        return res.json({ items: [{ label: 'Цель', value: target ? describeEntity(target) : '—' }] })
      })
    }
  }
}
