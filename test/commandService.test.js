import test from 'node:test'
import assert from 'node:assert/strict'
import { CommandService } from '../src/commandService.js'

function makeService() {
  const sent = []
  const feeds = []
  const bot = { entity: {}, chat: (text) => sent.push(text) }
  const record = { id: 'b1', name: 'Шахтёр', status: 'online', bot }
  const bots = {
    list: () => [record],
    require: (id) => {
      if (id !== record.id) throw new Error('unknown bot')
      return record
    },
    pushFeed: (entry) => feeds.push(entry)
  }
  const logger = { warn() {}, error() {}, child() { return this } }
  const service = new CommandService({ config: { mcChatLength: 256 }, logger, bots, registry: {} })
  return { service, sent, feeds }
}

test('/chat sends the remainder verbatim, as a server command or as chat', async () => {
  const { service, sent, feeds } = makeService()

  const command = await service.executeInput({ target: 'b1', input: '/chat /tp 123 123 123' })
  assert.equal(command.kind, 'server')
  assert.equal(sent[0], '/tp 123 123 123')

  const chat = await service.executeInput({ target: 'b1', input: '/chat привет   мир' })
  assert.equal(chat.kind, 'chat')
  assert.equal(sent[1], 'привет мир')

  const help = await service.executeInput({ target: 'b1', input: '/chat /help' })
  assert.equal(help.kind, 'server')
  assert.equal(sent[2], '/help')
  assert.deepEqual(feeds.map((feed) => feed.kind), ['out', 'out', 'out'])
})
