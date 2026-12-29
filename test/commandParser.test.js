import test from 'node:test'
import assert from 'node:assert/strict'
import { CommandRegistry } from '../src/commandRegistry.js'
import { classifyInput, normalizeActionParams, parseCommandInput, tokenize } from '../src/commandParser.js'
import { CommandError } from '../src/errors.js'

function makeRegistry() {
  const registry = new CommandRegistry()
  registry.registerPlugin({
    id: 'test',
    commands: {
      goto: {
        description: 'Walk',
        aliases: ['go'],
        params: [
          { name: 'x', type: 'number', label: 'X' },
          { name: 'y', type: 'number', label: 'Y' },
          { name: 'z', type: 'number', label: 'Z' },
          { name: 'range', type: 'number', label: 'Range', default: 1, min: 0, max: 16 }
        ],
        run() {}
      },
      flag: {
        params: [
          { name: 'enabled', type: 'boolean', default: false },
          { name: 'mode', type: 'select', default: 'fast', options: [{ value: 'fast', label: 'Fast' }, { value: 'safe', label: 'Safe' }] },
          { name: 'note', type: 'string', required: false }
        ],
        run() {}
      },
      ping: {
        params: [],
        run() {}
      },
      script: {
        rest: true,
        params: [
          { name: 'script', type: 'string', label: 'Script' }
        ],
        run() {}
      }
    }
  })
  return registry
}

test('classifyInput separates chat, plugin commands and raw server commands', () => {
  assert.deepEqual(classifyInput('  hello world  '), { type: 'chat', text: 'hello world' })
  assert.deepEqual(classifyInput('/goto 1 2 3'), { type: 'command', body: 'goto 1 2 3' })
  assert.deepEqual(classifyInput('//list'), { type: 'server', text: '/list' })
  assert.deepEqual(classifyInput('/chat /tp 123 123 123'), { type: 'server', text: '/tp 123 123 123' })
  assert.deepEqual(classifyInput('/chat привет всем'), { type: 'chat', text: 'привет всем' })
  assert.deepEqual(classifyInput('/chat   /reg secret'), { type: 'server', text: '/reg secret' })
  assert.deepEqual(classifyInput('/chatbox hi'), { type: 'command', body: 'chatbox hi' })
  assert.throws(() => classifyInput('   '), CommandError)
  assert.throws(() => classifyInput('/'), CommandError)
  assert.throws(() => classifyInput('//'), CommandError)
  assert.throws(() => classifyInput('/chat'), CommandError)
  assert.throws(() => classifyInput('/chat    '), CommandError)
})

test('tokenize supports quotes, escapes and detects broken quotes', () => {
  assert.deepEqual(tokenize('goto 1 2 3'), ['goto', '1', '2', '3'])
  assert.deepEqual(tokenize('say "hello world" \'x y\''), ['say', 'hello world', 'x y'])
  assert.deepEqual(tokenize('a "b \\" c"'), ['a', 'b " c'])
  assert.deepEqual(tokenize('empty "" tail'), ['empty', '', 'tail'])
  assert.throws(() => tokenize('say "oops'), /Незакрытая кавычка/)
})

test('parseCommandInput resolves aliases and coerces positional parameters', () => {
  const registry = makeRegistry()
  const parsed = parseCommandInput('go 10.5 64 -3', registry)
  assert.equal(parsed.command.name, 'goto')
  assert.deepEqual(parsed.params, { x: 10.5, y: 64, z: -3, range: 1 })

  const quoted = parseCommandInput('flag "true" safe ""', registry)
  assert.deepEqual(quoted.params, { enabled: true, mode: 'safe' })

  const object = normalizeActionParams(parsed.command, { x: '1', y: '2.5', z: '3' })
  assert.deepEqual(object, { x: 1, y: 2.5, z: 3, range: 1 })
})

test('parseCommandInput reports unknown commands, missing and extra arguments', () => {
  const registry = makeRegistry()
  assert.throws(() => parseCommandInput('nope', registry), /не найдена/)
  assert.throws(() => parseCommandInput('goto 1 2', registry), /Не хватает параметра «Z»/)
  assert.throws(() => parseCommandInput('ping extra', registry), /Лишние аргументы/)
  assert.throws(() => parseCommandInput('goto 1 2 3 4 5', registry), /Лишние аргументы/)
  assert.throws(() => parseCommandInput('goto 1 2 3 99', registry), /не может быть больше 16/)
  assert.throws(() => parseCommandInput('goto one 2 3', registry), /должен быть числом/)
})

test('rest commands keep the whole line as one parameter', () => {
  const registry = makeRegistry()
  const parsed = parseCommandInput('script /come Sells, /come Sells2', registry)
  assert.equal(parsed.command.name, 'script')
  assert.deepEqual(parsed.params, { script: '/come Sells, /come Sells2' })

  const quoted = parseCommandInput('script /chat "hello, world", /jump', registry)
  assert.deepEqual(quoted.params, { script: '/chat "hello, world", /jump' })
  assert.throws(() => parseCommandInput('script', registry), /Не хватает параметра «Script»/)
  assert.throws(() => registry.registerPlugin({ id: 'badrest', commands: { bad: { rest: true, params: [{ name: 'a' }, { name: 'b' }], run() {} } } }), /не более одного параметра/)
})

test('normalizeActionParams validates API payloads and booleans', () => {
  const registry = makeRegistry()
  const flag = registry.resolve('flag')
  assert.deepEqual(normalizeActionParams(flag, {}), { enabled: false, mode: 'fast' })
  assert.deepEqual(normalizeActionParams(flag, { enabled: 1, mode: 'safe', note: ' hi ' }), { enabled: true, mode: 'safe', note: 'hi' })
  assert.throws(() => normalizeActionParams(flag, { enabled: 'maybe' }), /true\/false/)
  assert.throws(() => normalizeActionParams(flag, { mode: 'turbo' }), /должен быть одним из/)
  assert.throws(() => normalizeActionParams(flag, { extra: 1 }), /Неизвестные параметры/)
  assert.throws(() => normalizeActionParams(flag, null), /должен быть объектом/)
})

test('registry rejects duplicate names and aliases and can roll a plugin back', () => {
  const registry = makeRegistry()
  assert.throws(() => registry.registerPlugin({ id: 'dupe', commands: { go: { run() {} } } }), /уже заняты/)
  assert.throws(() => registry.registerPlugin({ id: 'dupe2', commands: { fresh: { run() {} }, ping: { run() {} } } }), /уже заняты/)
  assert.equal(registry.resolve('fresh'), null, 'failed registration must be transactional')
  assert.throws(() => registry.registerPlugin({ id: 'bad', commands: { broken: {} } }), /функцию run/)

  registry.unregisterPlugin('test')
  assert.equal(registry.resolve('goto'), null)
  assert.equal(registry.resolve('go'), null)
})
