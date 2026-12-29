import test from 'node:test'
import assert from 'node:assert/strict'
import { describeEndReason, flattenReason } from '../src/botUtils.js'

test('flattenReason reads JSON chat components and arrays', () => {
  assert.equal(flattenReason('  Hello  '), 'Hello')
  assert.equal(flattenReason(JSON.stringify({ text: 'A', extra: [{ text: 'B' }, { text: 'C' }] })), 'ABC')
  assert.equal(flattenReason([{ text: 'x' }, 'y']), 'xy')
  assert.equal(flattenReason(JSON.stringify({ translate: 'multiplayer.disconnect.kicked' })), 'multiplayer.disconnect.kicked')
})

test('flattenReason reads NBT-encoded kick reasons from 1.20.3+ servers', () => {
  const nbtKick = {
    type: 'compound',
    value: {
      extra: {
        type: 'list',
        value: {
          type: 'compound',
          value: [
            { color: { type: 'string', value: 'red' }, text: { type: 'string', value: 'Вы не прошли проверку на робота :(\n' } },
            { color: { type: 'string', value: 'red' }, text: { type: 'string', value: 'Это не проблема! Заходите еще раз.\n' } }
          ]
        }
      },
      text: { type: 'string', value: '' }
    }
  }
  assert.equal(flattenReason(nbtKick), 'Вы не прошли проверку на робота :( Это не проблема! Заходите еще раз.')
  assert.equal(describeEndReason({ type: 'string', value: 'Просто строка' }), 'Просто строка')
  assert.equal(flattenReason(null), '')
})
