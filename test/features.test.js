import test from 'node:test'
import assert from 'node:assert/strict'
import autoPlugin, { splitScript } from '../plugins/auto.js'
import inventoryPlugin from '../plugins/inventory.js'

function makeBot(items) {
  const inventory = items.map((item) => ({ ...item }))
  const bot = {
    tossed: [],
    inventory: { items: () => inventory },
    toss: async (type, _metadata, count) => {
      let left = count
      for (let index = inventory.length - 1; index >= 0 && left > 0; index -= 1) {
        const item = inventory[index]
        if (item.type !== type) continue
        const take = Math.min(item.count, left)
        item.count -= take
        left -= take
        if (item.count === 0) inventory.splice(index, 1)
      }
      bot.tossed.push({ type, count })
    }
  }
  return bot
}

test('splitScript splits steps on commas outside quotes', () => {
  assert.deepEqual(splitScript('/come Sells, /come Sells2'), ['/come Sells', '/come Sells2'])
  assert.deepEqual(splitScript('/chat "a, b", /jump'), ['/chat "a, b"', '/jump'])
  assert.deepEqual(splitScript('  '), [])
})

test('/auto runs steps in order and stops at the first failed step', async () => {
  const calls = []
  const services = {
    commands: {
      executeInput: async ({ target, input, source }) => {
        calls.push({ target, input, source })
        return { ok: true, results: [{ ok: true }] }
      }
    }
  }
  const output = await autoPlugin.commands.auto.run({
    bot: {},
    botId: 'bot-1',
    args: { script: '/come Sells, /come Sells2' },
    services
  })
  assert.deepEqual(calls, [
    { target: 'bot-1', input: '/come Sells', source: 'auto' },
    { target: 'bot-1', input: '/come Sells2', source: 'auto' }
  ])
  assert.match(output, /2 из 2/)

  const failing = {
    commands: {
      executeInput: async () => ({ ok: false, results: [{ ok: false, message: 'нет пути' }] })
    }
  }
  await assert.rejects(
    () => autoPlugin.commands.auto.run({ bot: {}, botId: 'bot-2', args: { script: '/come Sells, /come Sells2' }, services: failing }),
    /Шаг 1 «\/come Sells» не выполнен: нет пути/
  )
})

test('/drop all empties every stack and /drop <item> all empties that item', async () => {
  const everything = makeBot([
    { type: 1, name: 'dirt', count: 64 },
    { type: 2, name: 'stone', count: 5 },
    { type: 1, name: 'dirt', count: 10 }
  ])
  const allOutput = await inventoryPlugin.commands.drop.run({ bot: everything, args: { item: 'all', count: '1' } })
  assert.deepEqual(everything.tossed, [{ type: 1, count: 74 }, { type: 2, count: 5 }])
  assert.equal(everything.inventory.items().length, 0)
  assert.match(allOutput, /dirt ×74/)

  const oneItem = makeBot([{ type: 1, name: 'dirt', count: 64 }, { type: 2, name: 'stone', count: 5 }])
  await inventoryPlugin.commands.drop.run({ bot: oneItem, args: { item: 'dirt', count: 'all' } })
  assert.deepEqual(oneItem.tossed, [{ type: 1, count: 64 }])
  assert.deepEqual(oneItem.inventory.items().map((item) => item.name), ['stone'])
})

test('/chest all deposits the whole inventory into the nearest chest window', async () => {
  const deposits = []
  let closed = false
  const bot = makeBot([{ type: 1, name: 'dirt', count: 20 }, { type: 2, name: 'stone', count: 5 }])
  bot.entity = { position: { distanceTo: () => 1 } }
  bot.findBlock = ({ matching, maxDistance }) => {
    const chest = { name: 'chest', position: { x: 1, y: 64, z: 1 } }
    assert.equal(matching(chest), true)
    assert.equal(maxDistance, 8)
    return chest
  }
  bot.openContainer = async () => ({
    deposit: async (type, _metadata, count) => { deposits.push({ type, count }) },
    close: () => { closed = true }
  })
  const output = await inventoryPlugin.commands.chest.run({ bot, args: { item: 'all', count: '1', radius: 8 } })
  assert.deepEqual(deposits, [{ type: 1, count: 20 }, { type: 2, count: 5 }])
  assert.equal(closed, true)
  assert.match(output, /В сундук положено: dirt ×20, stone ×5/)
})
