import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CommandRegistry } from '../src/commandRegistry.js'
import { PluginManager } from '../src/pluginManager.js'
import { createLogger } from '../src/logger.js'

const builtinsDir = fileURLToPath(new URL('../plugins', import.meta.url))

test('built-in plugins load in dependency order and expose commands', async () => {
  const registry = new CommandRegistry()
  const manager = new PluginManager({ pluginsDir: builtinsDir, registry, logger: createLogger({ level: 'silent' }) })
  manager.setServices({ config: {}, bots: null, commands: null, plugins: manager })
  await manager.loadAll()

  assert.deepEqual(manager.errors, [])
  assert.deepEqual(manager.plugins.map((plugin) => plugin.id), ['core', 'auto', 'movement', 'antiafk', 'inventory', 'mining', 'combat'])
  assert.equal(registry.publicCommands().length, 27)

  const movement = manager.publicPlugins().find((plugin) => plugin.id === 'movement')
  assert.equal(movement.widget.endpoint, '/api/plugins/movement/widget')
  assert.ok(movement.commands.some((command) => command.usage === '/goto <x> <y> <z> [range]'))
  assert.equal(registry.resolve('go').name, 'goto')
  assert.equal(registry.resolveInPlugin('movement', 'goto').pluginId, 'movement')
  assert.equal(registry.resolveInPlugin('core', 'goto'), null)
  assert.deepEqual(
    manager.plugins.filter((plugin) => plugin.router).map((plugin) => plugin.id),
    ['movement', 'inventory', 'mining', 'combat'],
    'plugins with web routes should expose an Express router'
  )
  assert.equal(manager.publicPlugins().find((plugin) => plugin.id === 'core').hasRoutes, false)
  assert.equal(registry.resolve('help').hidden, true)
})

test('invalid plugins are isolated and conflicting registration is rolled back', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'botfabrik-plugins-'))
  try {
    await writeFile(path.join(dir, 'one.js'), `
      export default {
        id: 'one',
        order: 10,
        commands: {
          ping: { run: () => 'one' },
          pong: { run: () => 'one' }
        },
        web: { routes(router) { router.get('/hello', (req, res) => res.json({ ok: true })) } }
      }
    `)
    await writeFile(path.join(dir, 'two.js'), `
      export default {
        id: 'two',
        commands: {
          ping: { run: () => 'two' },
          unique: { run: () => 'two' }
        }
      }
    `)
    await writeFile(path.join(dir, 'cycle-a.js'), `export default { id: 'cycle-a', dependsOn: ['cycle-b'], commands: {} }`)
    await writeFile(path.join(dir, 'cycle-b.js'), `export default { id: 'cycle-b', dependsOn: ['cycle-a'], commands: {} }`)
    await writeFile(path.join(dir, 'needs-missing.js'), `export default { id: 'needs-missing', dependsOn: ['nope'], commands: {} }`)
    await writeFile(path.join(dir, 'broken.js'), `export default { id: 'Broken Id', commands: {} }`)

    const registry = new CommandRegistry()
    const manager = new PluginManager({ pluginsDir: dir, registry, logger: createLogger({ level: 'silent' }) })
    manager.setServices({ config: {}, bots: null, commands: null, plugins: manager })
    await manager.loadAll()

    assert.deepEqual(manager.plugins.map((plugin) => plugin.id), ['one'])
    assert.equal(registry.resolve('ping').pluginId, 'one')
    assert.equal(registry.resolve('pong').pluginId, 'one')
    assert.equal(registry.resolve('unique'), null, 'commands of a failed plugin must be removed')
    assert.ok(manager.errors.some((error) => error.includes('two.js') && error.includes('уже заняты')))
    assert.ok(manager.errors.some((error) => error.includes('broken.js')))
    assert.ok(manager.errors.some((error) => error.includes('циклическая зависимость')))
    assert.ok(manager.errors.some((error) => error.includes('needs-missing.js') && error.includes('nope')))
    assert.equal(manager.plugins[0].router.stack.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('DISABLED_PLUGINS skips a plugin and anything that depends on it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'botfabrik-disabled-'))
  try {
    await writeFile(path.join(dir, 'base.js'), `export default { id: 'base', order: 1, commands: { basecmd: { run() {} } } }`)
    await writeFile(path.join(dir, 'child.js'), `export default { id: 'child', order: 2, dependsOn: ['base'], commands: { childcmd: { run() {} } } }`)
    const registry = new CommandRegistry()
    const manager = new PluginManager({ pluginsDir: dir, registry, logger: createLogger({ level: 'silent' }), disabled: ['base'] })
    manager.setServices({ config: {}, bots: null, commands: null, plugins: manager })
    await manager.loadAll()

    assert.deepEqual(manager.plugins, [])
    assert.equal(registry.resolve('basecmd'), null)
    assert.equal(registry.resolve('childcmd'), null)
    assert.ok(manager.errors.some((error) => error.includes('child.js') && error.includes('base')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
