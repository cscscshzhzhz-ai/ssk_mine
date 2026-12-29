import express from 'express'
import path from 'node:path'
import { readdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validatePlugin(raw, file) {
  if (!isPlainObject(raw)) throw new Error('модуль должен экспортировать объект плагина через export default')
  const id = String(raw.id ?? '').trim()
  if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(id)) throw new Error('id должен состоять из a-z, 0-9 и «-» (2–32 символа)')
  if (raw.setup !== undefined && typeof raw.setup !== 'function') throw new Error('setup должен быть функцией')
  if (raw.teardown !== undefined && typeof raw.teardown !== 'function') throw new Error('teardown должен быть функцией')
  if (raw.onLoad !== undefined && typeof raw.onLoad !== 'function') throw new Error('onLoad должен быть функцией')
  if (raw.web !== undefined && !isPlainObject(raw.web)) throw new Error('web должен быть объектом')
  if (raw.web?.routes !== undefined && typeof raw.web.routes !== 'function') throw new Error('web.routes должен быть функцией (router, services, logger)')
  if (raw.web?.widget !== undefined) {
    if (!isPlainObject(raw.web.widget) || typeof raw.web.widget.endpoint !== 'string' || !raw.web.widget.endpoint.startsWith('/')) {
      throw new Error('web.widget должен содержать label и endpoint, начинающийся с «/»')
    }
  }
  const dependsOn = raw.dependsOn === undefined ? [] : raw.dependsOn
  if (!Array.isArray(dependsOn) || dependsOn.some((dep) => typeof dep !== 'string')) throw new Error('dependsOn должен быть массивом id плагинов')
  if (dependsOn.includes(id)) throw new Error('плагин не может зависеть от самого себя')

  return {
    ...raw,
    id,
    name: raw.name ? String(raw.name) : id,
    version: raw.version ? String(raw.version) : '0.0.0',
    description: raw.description ? String(raw.description) : '',
    author: raw.author ? String(raw.author) : '',
    order: Number.isFinite(raw.order) ? raw.order : 100,
    dependsOn: [...new Set(dependsOn)],
    commands: raw.commands ?? {},
    web: raw.web ?? {},
    sourceFile: path.basename(file)
  }
}

/**
 * Discovers plugins in plugins/, resolves dependencies, registers commands and
 * mounts each plugin's Express router under /api/plugins/<id>.
 */
export class PluginManager {
  constructor({ pluginsDir, registry, logger, disabled = [] }) {
    this.pluginsDir = pluginsDir
    this.registry = registry
    this.logger = logger
    this.disabled = new Set(disabled)
    this.services = null
    this.plugins = []
    this.errors = []
  }

  setServices(services) {
    this.services = services
  }

  _reportError(file, error) {
    const message = `${file}: ${error?.message || error}`
    this.errors.push(message)
    this.logger.error(`Плагин не загружен — ${message}`)
  }

  async loadAll() {
    if (!this.services) throw new Error('PluginManager.setServices() должен быть вызван до loadAll()')
    this.plugins = []
    this.errors = []

    let entries = []
    try {
      entries = await readdir(this.pluginsDir, { withFileTypes: true })
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      this.logger.warn(`Каталог плагинов не найден: ${this.pluginsDir}`)
    }

    const files = entries
      .filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name) && !entry.name.startsWith('_') && !entry.name.endsWith('.test.js'))
      .map((entry) => entry.name)
      .sort()

    const candidates = []
    for (const file of files) {
      const fullPath = path.join(this.pluginsDir, file)
      try {
        const module = await import(pathToFileURL(fullPath).href)
        const plugin = validatePlugin(module.default, fullPath)
        if (this.disabled.has(plugin.id)) {
          this.logger.info(`Плагин ${plugin.id} отключён через DISABLED_PLUGINS`)
          continue
        }
        candidates.push(plugin)
      } catch (error) {
        this._reportError(file, error)
      }
    }

    const pending = new Map()
    for (const plugin of candidates) {
      if (pending.has(plugin.id)) {
        this._reportError(plugin.sourceFile, new Error(`id «${plugin.id}» уже используется плагином ${pending.get(plugin.id).sourceFile}`))
        continue
      }
      pending.set(plugin.id, plugin)
    }

    let pruned = true
    while (pruned) {
      pruned = false
      for (const [id, plugin] of pending) {
        const missing = plugin.dependsOn.filter((dep) => !pending.has(dep))
        if (missing.length) {
          this._reportError(plugin.sourceFile, new Error(`не найдены зависимости: ${missing.join(', ')}`))
          pending.delete(id)
          pruned = true
        }
      }
    }

    const ordered = []
    const loadedIds = new Set()
    while (pending.size) {
      const ready = [...pending.values()]
        .filter((plugin) => plugin.dependsOn.every((dep) => loadedIds.has(dep)))
        .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
      if (!ready.length) {
        for (const plugin of pending.values()) {
          this._reportError(plugin.sourceFile, new Error(`циклическая зависимость плагинов: ${[...pending.keys()].join(', ')}`))
        }
        break
      }
      const next = ready[0]
      pending.delete(next.id)
      loadedIds.add(next.id)
      ordered.push(next)
    }

    for (const plugin of ordered) {
      try {
        await this._activate(plugin)
      } catch (error) {
        this._reportError(plugin.sourceFile, error)
      }
    }

    this.logger.info(`Плагинов загружено: ${this.plugins.length}${this.errors.length ? `, с ошибками: ${this.errors.length}` : ''}`)
    return this.plugins
  }

  async _activate(plugin) {
    this.registry.registerPlugin(plugin)
    try {
      if (typeof plugin.onLoad === 'function') await plugin.onLoad(this.services)
      let router = null
      if (plugin.web.routes) {
        router = express.Router()
        await plugin.web.routes(router, this.services, this.logger.child(`plugin:${plugin.id}`))
      }
      const loaded = {
        ...plugin,
        router,
        web: {
          ...plugin.web,
          widget: plugin.web.widget
            ? { label: plugin.web.widget.label ? String(plugin.web.widget.label) : 'Состояние', endpoint: plugin.web.widget.endpoint }
            : null
        }
      }
      this.plugins.push(loaded)
      this.logger.info(`Плагин ${plugin.id}@${plugin.version} загружен (${Object.keys(plugin.commands).length} команд)`)
    } catch (error) {
      this.registry.unregisterPlugin(plugin.id)
      throw error
    }
  }

  publicPlugins() {
    return this.plugins.map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      author: plugin.author,
      commands: this.registry.publicCommands(plugin.id),
      widget: plugin.web.widget,
      hasRoutes: Boolean(plugin.router)
    }))
  }

  setupBot(record, bot) {
    for (const plugin of this.plugins) {
      if (typeof plugin.setup !== 'function') continue
      const cleanups = []
      const ctx = {
        bot,
        botId: record.id,
        botName: record.name,
        config: this.services.config,
        services: this.services,
        logger: this.logger.child(`plugin:${plugin.id}:${record.name}`),
        onCleanup(fn) {
          if (typeof fn === 'function') cleanups.push(fn)
        }
      }
      record.pluginContexts.set(plugin.id, { plugin, ctx, cleanups })
      try {
        const result = plugin.setup(ctx)
        if (result && typeof result.then === 'function') {
          result.catch((error) => this.logger.error(`Ошибка setup плагина ${plugin.id} для ${record.name}`, error))
        }
      } catch (error) {
        this.logger.error(`Ошибка setup плагина ${plugin.id} для ${record.name}`, error)
      }
    }
  }

  teardownBot(record, bot) {
    const states = [...record.pluginContexts.values()]
    record.pluginContexts.clear()
    for (const state of states) {
      try {
        if (typeof state.plugin.teardown === 'function') {
          const result = state.plugin.teardown(state.ctx)
          if (result && typeof result.catch === 'function') result.catch((error) => this.logger.error(`Ошибка teardown плагина ${state.plugin.id}`, error))
        }
      } catch (error) {
        this.logger.error(`Ошибка teardown плагина ${state.plugin.id}`, error)
      }
      for (const cleanup of state.cleanups.slice().reverse()) {
        try {
          const result = cleanup()
          if (result && typeof result.catch === 'function') result.catch((error) => this.logger.error(`Ошибка cleanup плагина ${state.plugin.id}`, error))
        } catch (error) {
          this.logger.error(`Ошибка cleanup плагина ${state.plugin.id}`, error)
        }
      }
    }
    void bot
  }
}
