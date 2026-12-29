import pathfinderPkg from 'mineflayer-pathfinder'
import toolPkg from 'mineflayer-tool'
import { Vec3 } from 'vec3'
import { CommandError } from '../src/errors.js'
import { ensurePathfinder, normalizeBlockName, pathError } from '../src/botUtils.js'

const { goals } = pathfinderPkg
const { plugin: toolPlugin } = toolPkg

function resolveBlock(bot, rawName) {
  const name = normalizeBlockName(rawName)
  const definition = bot.registry.blocksByName?.[name]
  if (!definition) throw new CommandError(`Блок «${rawName}» не найден в Minecraft 1.21.11`)
  return { name, definition }
}

async function digBlock(bot, block) {
  if (!block || ['air', 'cave_air', 'void_air'].includes(block.name)) throw new CommandError('Блок уже разрушен')
  const pathfinder = ensurePathfinder(bot)

  if (!bot.canDigBlock(block)) {
    try {
      await pathfinder.goto(new goals.GoalLookAtBlock(block.position, bot.world, { reach: 4.3 }))
    } catch (error) {
      throw pathError(error, 'Не удалось подойти к блоку')
    }
  }

  const fresh = bot.blockAt(block.position)
  if (!fresh || fresh.type !== block.type) throw new CommandError('Блок исчез до начала добычи')
  if (!bot.canDigBlock(fresh)) throw new CommandError('Блок вне зоны досягаемости')
  if (!bot.tool) throw new CommandError('Плагин инструментов не загружен')

  try {
    await bot.tool.equipForBlock(fresh, { requireHarvest: true })
  } catch (error) {
    throw new CommandError(`Не удалось подобрать инструмент для ${fresh.name}: ${error.message}`)
  }
  try {
    await bot.dig(fresh, true, 'raycast')
  } catch (error) {
    throw new CommandError(`Не удалось добыть ${fresh.name}: ${error.message}`)
  }
}

export default {
  id: 'mining',
  name: 'Добыча',
  version: '1.0.0',
  order: 40,
  author: 'BotFabrik',
  dependsOn: ['movement'],
  description: 'Автоматическая добыча блоков: подойти, выбрать лучший инструмент, выкопать.',
  commands: {
    mine: {
      description: 'Добыть несколько блоков указанного типа в радиусе',
      aliases: ['dig'],
      params: [
        { name: 'block', type: 'string', label: 'Блок', placeholder: 'oak_log' },
        { name: 'count', type: 'integer', label: 'Количество', default: 1, min: 1, max: 64, placeholder: '1' },
        { name: 'radius', type: 'number', label: 'Радиус поиска', default: 24, min: 2, max: 96, placeholder: '24' }
      ],
      async run({ bot, args }) {
        const { name, definition } = resolveBlock(bot, args.block)
        const failed = new Set()
        let mined = 0
        let lastError = null

        for (let index = 0; index < args.count; index += 1) {
          const positions = bot.findBlocks({ matching: definition.id, maxDistance: args.radius, count: 64 })
            .filter((position) => !failed.has(`${position.x},${position.y},${position.z}`))
          if (!positions.length) break

          let success = false
          for (const position of positions.slice(0, 4)) {
            const block = bot.blockAt(position)
            if (!block || block.type !== definition.id) continue
            try {
              await digBlock(bot, block)
              success = true
              mined += 1
              break
            } catch (error) {
              lastError = error
              failed.add(`${position.x},${position.y},${position.z}`)
            }
          }
          if (!success) break
        }

        if (!mined) {
          if (lastError) throw new CommandError(`Не удалось добыть «${name}»: ${lastError.message}`)
          throw new CommandError(`Блоки «${name}» не найдены в радиусе ${args.radius}`)
        }
        return `Добыто: ${name} ×${mined}${mined < args.count ? ` из ${args.count}` : ''}`
      }
    },
    block_at: {
      description: 'Добыть конкретный блок по координатам',
      params: [
        { name: 'x', type: 'integer', label: 'X', placeholder: '0' },
        { name: 'y', type: 'integer', label: 'Y', placeholder: '64' },
        { name: 'z', type: 'integer', label: 'Z', placeholder: '0' }
      ],
      async run({ bot, args }) {
        const block = bot.blockAt(new Vec3(args.x, args.y, args.z))
        if (!block || ['air', 'cave_air', 'void_air'].includes(block.name)) throw new CommandError('В этой точке нет блока')
        await digBlock(bot, block)
        return `Блок ${block.name} в точке ${args.x} ${args.y} ${args.z} добыт`
      }
    }
  },
  setup(ctx) {
    ensurePathfinder(ctx.bot)
    if (!ctx.bot.tool) ctx.bot.loadPlugin(toolPlugin)
    ctx.onCleanup(() => {
      try {
        ctx.bot.stopDigging()
      } catch {
        // Digging may not be active or the bot may already be disconnected.
      }
    })
  },
  web: {
    widget: {
      label: 'Инструмент',
      endpoint: '/api/plugins/mining/widget'
    },
    routes(router, services) {
      router.get('/widget', (req, res) => {
        const record = services.bots.get(String(req.query.botId || ''))
        const bot = record?.status === 'online' ? record.bot : null
        const held = bot?.heldItem?.name
        return res.json({ items: [{ label: 'В руке', value: held || '—' }] })
      })
    }
  }
}
