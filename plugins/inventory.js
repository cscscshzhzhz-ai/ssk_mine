import pathfinderPkg from 'mineflayer-pathfinder'
import { CommandError } from '../src/errors.js'
import { ensurePathfinder, normalizeItemName, pathError } from '../src/botUtils.js'

const { goals } = pathfinderPkg

const DESTINATIONS = {
  hand: 'hand',
  'off-hand': 'off-hand',
  head: 'head',
  torso: 'torso',
  legs: 'legs',
  feet: 'feet'
}

function findItem(bot, rawName) {
  const wanted = normalizeItemName(rawName)
  const items = bot.inventory.items()
  return items.find((item) => item.name === wanted) || items.find((item) => item.name.includes(wanted)) || null
}

function requireItem(bot, rawName) {
  const item = findItem(bot, rawName)
  if (!item) throw new CommandError(`Предмет «${rawName}» не найден в инвентаре`)
  return item
}

function itemSummary(bot) {
  const counts = new Map()
  let slots = 0
  for (const item of bot.inventory.items()) {
    counts.set(item.name, (counts.get(item.name) || 0) + item.count)
    slots += 1
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  return { counts: sorted, slots, total: sorted.reduce((sum, [, count]) => sum + count, 0) }
}

export default {
  id: 'inventory',
  name: 'Инвентарь',
  version: '1.0.0',
  order: 30,
  author: 'BotFabrik',
  description: 'Инвентарь, экипировка, использование предметов, крафт и выбрасывание вещей.',
  commands: {
    inventory: {
      description: 'Показать предметы в инвентаре',
      aliases: ['inv'],
      params: [],
      run({ bot }) {
        const summary = itemSummary(bot)
        if (!summary.counts.length) return 'Инвентарь пуст'
        const shown = summary.counts.slice(0, 20).map(([name, count]) => `${name} ×${count}`).join(', ')
        return `Занято слотов: ${summary.slots}, всего предметов: ${summary.total}. ${shown}${summary.counts.length > 20 ? ` ... и ещё ${summary.counts.length - 20} видов` : ''}`
      }
    },
    equip: {
      description: 'Экипировать предмет из инвентаря',
      params: [
        { name: 'item', type: 'string', label: 'Предмет', placeholder: 'iron_pickaxe' },
        {
          name: 'destination',
          type: 'select',
          label: 'Куда',
          default: 'hand',
          options: [
            { value: 'hand', label: 'В руку' },
            { value: 'off-hand', label: 'В левую руку' },
            { value: 'head', label: 'Шлем' },
            { value: 'torso', label: 'Нагрудник' },
            { value: 'legs', label: 'Поножи' },
            { value: 'feet', label: 'Ботинки' }
          ]
        }
      ],
      async run({ bot, args }) {
        const item = requireItem(bot, args.item)
        const destination = DESTINATIONS[args.destination]
        if (!destination) throw new CommandError(`Неизвестный слот «${args.destination}»`)
        try {
          await bot.equip(item, destination)
        } catch (error) {
          throw new CommandError(`Не удалось экипировать ${item.name}: ${error.message}`)
        }
        return `Экипировано: ${item.name} → ${args.destination}`
      }
    },
    drop: {
      description: 'Выбросить предмет из инвентаря',
      aliases: ['toss'],
      params: [
        { name: 'item', type: 'string', label: 'Предмет', placeholder: 'dirt' },
        { name: 'count', type: 'integer', label: 'Количество', default: 1, min: 1, max: 64, placeholder: '1' }
      ],
      async run({ bot, args }) {
        const item = requireItem(bot, args.item)
        const count = Math.min(args.count, item.count)
        try {
          await bot.toss(item.type, null, count)
        } catch (error) {
          throw new CommandError(`Не удалось выбросить ${item.name}: ${error.message}`)
        }
        return `Выброшено: ${item.name} ×${count}${count < args.count ? ` (в стопке только ${item.count})` : ''}`
      }
    },
    use: {
      description: 'Использовать предмет: еду съесть, остальное активировать (лук, зелье, жемчуг)',
      params: [
        { name: 'item', type: 'string', label: 'Предмет', required: false, placeholder: 'golden_apple' }
      ],
      async run({ bot, args }) {
        if (args.item) {
          const item = requireItem(bot, args.item)
          try {
            await bot.equip(item, 'hand')
          } catch (error) {
            throw new CommandError(`Не удалось взять ${item.name} в руку: ${error.message}`)
          }
        }
        const held = bot.heldItem
        if (!held) throw new CommandError('В руке нет предмета')
        if (bot.registry.foodsByName?.[held.name]) {
          try {
            await bot.consume()
          } catch (error) {
            if (/food is full/i.test(error.message)) throw new CommandError('Бот сыт: еда не нужна')
            throw new CommandError(`Не удалось съесть ${held.name}: ${error.message}`)
          }
          return `Съедено: ${held.name}`
        }
        bot.activateItem()
        return `Используется: ${held.name}`
      }
    },
    release: {
      description: 'Перестать использовать предмет в руке (отпустить лук, прекратить пить)',
      params: [],
      run({ bot }) {
        bot.deactivateItem()
        return 'Использование предмета остановлено'
      }
    },
    craft: {
      description: 'Скрафтить предмет; верстак ищется в радиусе 16 блоков, если рецепт его требует',
      params: [
        { name: 'item', type: 'string', label: 'Предмет', placeholder: 'crafting_table' },
        { name: 'count', type: 'integer', label: 'Крафтов', default: 1, min: 1, max: 64, placeholder: '1' }
      ],
      async run({ bot, args }) {
        const wanted = normalizeItemName(args.item)
        const itemDef = bot.registry.itemsByName?.[wanted]
        if (!itemDef) throw new CommandError(`Предмет «${args.item}» не найден в Minecraft 1.21.11`)

        let table = null
        let recipes = bot.recipesFor(itemDef.id, null, 1, null)
        if (!recipes.length) {
          table = bot.findBlock({ matching: (block) => block?.name === 'crafting_table', maxDistance: 16 })
          if (!table) throw new CommandError('Для рецепта нужен верстак, но в радиусе 16 блоков его нет')
          if (bot.entity.position.distanceTo(table.position) > 4) {
            ensurePathfinder(bot)
            try {
              await bot.pathfinder.goto(new goals.GoalNear(table.position.x, table.position.y, table.position.z, 2))
            } catch (error) {
              throw pathError(error, 'Не удалось подойти к верстаку')
            }
          }
          recipes = bot.recipesFor(itemDef.id, null, 1, table)
        }
        if (!recipes.length) throw new CommandError(`Недостаточно материалов для «${wanted}»`)

        const recipe = recipes[0]
        try {
          await bot.craft(recipe, args.count, table)
        } catch (error) {
          throw new CommandError(`Крафт не удался: ${error.message}`)
        }
        const produced = (recipe.result?.count ?? 1) * args.count
        return `Создано: ${wanted} ×${produced} (операций крафта: ${args.count})`
      }
    }
  },
  web: {
    widget: {
      label: 'Инвентарь',
      endpoint: '/api/plugins/inventory/widget'
    },
    routes(router, services) {
      router.get('/widget', (req, res) => {
        const record = services.bots.get(String(req.query.botId || ''))
        const bot = record?.status === 'online' ? record.bot : null
        if (!bot) return res.json({ items: [{ label: 'Инвентарь', value: '—' }] })
        const summary = itemSummary(bot)
        return res.json({
          items: [
            { label: 'Занято', value: `${summary.slots} сл.` },
            { label: 'Предметов', value: String(summary.total) }
          ]
        })
      })
    }
  }
}
