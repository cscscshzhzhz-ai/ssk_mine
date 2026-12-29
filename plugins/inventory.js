import pathfinderPkg from 'mineflayer-pathfinder'
import { CommandError } from '../src/errors.js'
import { ensurePathfinder, normalizeItemName, pathError } from '../src/botUtils.js'

const { goals } = pathfinderPkg

const CHEST_BLOCK_NAMES = new Set(['chest', 'trapped_chest', 'barrel'])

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

/** Groups every stack of the inventory by item type, optionally for one type only. */
function itemTotals(bot, itemType = null) {
  const totals = new Map()
  for (const item of bot.inventory.items()) {
    if (itemType !== null && item.type !== itemType) continue
    const entry = totals.get(item.type) || { type: item.type, name: item.name, count: 0 }
    entry.count += item.count
    totals.set(item.type, entry)
  }
  return [...totals.values()]
}

/** Resolves "<item> [count|all]" into a list of { type, name, count } entries. */
function resolveMoves(bot, rawItem, rawCount, actionLabel) {
  const wanted = normalizeItemName(rawItem)
  const countText = String(rawCount ?? '1').trim().toLowerCase()
  if (wanted === 'all') {
    const entries = itemTotals(bot)
    if (!entries.length) throw new CommandError(`Инвентарь пуст — ${actionLabel} нечего`)
    return entries
  }

  const item = requireItem(bot, rawItem)
  const total = itemTotals(bot, item.type)[0]?.count || 0
  let count = total
  if (countText !== 'all') {
    const parsed = Number(countText)
    if (!Number.isInteger(parsed) || parsed < 1) throw new CommandError('Количество должно быть целым числом или all')
    count = Math.min(parsed, total)
  }
  return [{ type: item.type, name: item.name, count }]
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
      description: 'Выбросить предмет из инвентаря; item или count = all выбрасывает всё',
      aliases: ['toss'],
      params: [
        { name: 'item', type: 'string', label: 'Предмет или all', placeholder: 'dirt или all' },
        { name: 'count', type: 'string', label: 'Количество или all', default: '1', placeholder: '1 или all' }
      ],
      async run({ bot, args }) {
        const entries = resolveMoves(bot, args.item, args.count, 'выбрасывать')
        const dropped = []
        for (const entry of entries) {
          try {
            await bot.toss(entry.type, null, entry.count)
          } catch (error) {
            throw new CommandError(`Не удалось выбросить ${entry.name}: ${error.message}`)
          }
          dropped.push(`${entry.name} ×${entry.count}`)
        }
        return `Выброшено: ${dropped.join(', ')}`
      }
    },
    chest: {
      description: 'Положить предметы в сундук рядом; item или count = all кладёт всё',
      aliases: ['deposit', 'put'],
      params: [
        { name: 'item', type: 'string', label: 'Предмет или all', placeholder: 'dirt или all' },
        { name: 'count', type: 'string', label: 'Количество или all', default: '1', placeholder: '1 или all' },
        { name: 'radius', type: 'number', label: 'Радиус поиска', default: 8, min: 2, max: 32, placeholder: '8' }
      ],
      async run({ bot, args }) {
        const entries = resolveMoves(bot, args.item, args.count, 'класть в сундук')
        const block = bot.findBlock({
          matching: (candidate) => Boolean(candidate) && CHEST_BLOCK_NAMES.has(candidate.name),
          maxDistance: args.radius
        })
        if (!block) throw new CommandError(`Сундук не найден в радиусе ${args.radius} блоков`)

        if (bot.entity.position.distanceTo(block.position) > 4) {
          ensurePathfinder(bot)
          try {
            await bot.pathfinder.goto(new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2))
          } catch (error) {
            throw pathError(error, 'Не удалось подойти к сундуку')
          }
        }

        let chest
        try {
          chest = await bot.openContainer(block)
        } catch (error) {
          throw new CommandError(`Не удалось открыть сундук: ${error.message}`)
        }

        const stored = []
        try {
          for (const entry of entries) {
            try {
              await chest.deposit(entry.type, null, entry.count)
            } catch (error) {
              const reason = /destination full/i.test(String(error.message)) ? 'в сундуке нет свободного места' : error.message
              throw new CommandError(`Не удалось положить ${entry.name}: ${reason}`)
            }
            stored.push(`${entry.name} ×${entry.count}`)
          }
        } finally {
          try {
            chest.close()
          } catch {
            // The chest window may already be closed by the server.
          }
        }
        return `В сундук положено: ${stored.join(', ')}`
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
