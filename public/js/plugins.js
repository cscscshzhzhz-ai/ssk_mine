import { api } from './api.js'
import { h, icon, plural, replace } from './dom.js'
import { getBot, getTargetBot, store, targetBots } from './store.js'
import { toast, toastFromError } from './toasts.js'
import { refs } from './ui.js'

const PLUGIN_ICONS = {
  core: 'cpu',
  movement: 'compass',
  inventory: 'backpack',
  mining: 'hammer',
  combat: 'crosshair'
}

let onUnauthorized = () => {}
let widgetSequence = 0

function findCommand(pluginId, commandName) {
  const plugin = store.plugins.find((item) => item.id === pluginId)
  const command = plugin?.commands.find((item) => item.name === commandName)
  return { plugin, command }
}

function currentTargetName() {
  if (store.target === 'all') return `Все боты (${targetBots().length})`
  return getBot(store.target)?.name || '—'
}

// ------------------------------------------------------------------ widgets

export async function refreshWidgets() {
  const sequence = ++widgetSequence
  const containers = [...refs.pluginList.querySelectorAll('[data-widget-endpoint]')]
  await Promise.all(containers.map(async (container) => {
    try {
      const data = await api.getWidget(container.dataset.widgetEndpoint, store.target === 'all' ? null : store.target)
      if (sequence !== widgetSequence) return
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item.label === 'string' && typeof item.value === 'string')
        : []
      if (!items.length) {
        container.hidden = true
        return
      }
      replace(container, ...items.map((item) => h('span', { class: 'widget-chip' },
        h('span', { text: item.label }),
        h('b', { text: item.value })
      )))
      container.hidden = false
    } catch (error) {
      if (sequence !== widgetSequence) return
      container.hidden = true
      if (error?.status === 401) onUnauthorized()
    }
  }))
}

// ------------------------------------------------------------------ render

function buildField(pluginId, command, param) {
  const inputId = `cmd-${pluginId}-${command.name}-${param.name}`
  if (param.type === 'boolean') {
    return h('label', { class: 'command-field command-field--check', htmlFor: inputId },
      h('input', {
        id: inputId,
        name: param.name,
        type: 'checkbox',
        checked: Boolean(param.default)
      }),
      h('span', { text: param.label || param.name })
    )
  }

  let field
  if (param.type === 'select') {
    field = h('select', { id: inputId, name: param.name })
    for (const option of param.options || []) {
      field.appendChild(h('option', { value: option.value, text: option.label || option.value }))
    }
    if (param.default !== undefined) field.value = String(param.default)
  } else {
    const isNumeric = param.type === 'number' || param.type === 'integer'
    field = h('input', {
      id: inputId,
      name: param.name,
      type: isNumeric ? 'number' : 'text',
      value: param.default !== undefined && param.default !== null ? String(param.default) : '',
      placeholder: param.placeholder || '',
      required: Boolean(param.required),
      min: isNumeric && param.min !== undefined ? param.min : undefined,
      max: isNumeric && param.max !== undefined ? param.max : undefined,
      step: param.type === 'integer' ? '1' : isNumeric ? 'any' : undefined,
      autocomplete: 'off',
      spellcheck: false
    })
  }

  return h('label', { class: 'command-field', htmlFor: inputId },
    h('span', { text: param.label || param.name }),
    field
  )
}

function buildForm(pluginId, command) {
  const form = h('form', {
    class: 'command-form',
    dataset: { pluginId, command: command.name },
    attrs: { 'aria-label': `Команда ${command.usage}` }
  },
    h('p', { class: 'command-form__usage', text: command.usage }),
    h('div', { class: 'command-form__fields' }, ...command.params.map((param) => buildField(pluginId, command, param))),
    h('div', { class: 'command-form__actions' },
      h('span', { class: 'command-form__target' }, 'Получатель: ', h('b', { dataset: { targetLabel: '' }, text: currentTargetName() })),
      h('button', { class: 'btn btn--tiny btn--primary', type: 'submit' }, icon('play'), h('span', { text: 'Выполнить' }))
    )
  )
  return form
}

function buildCommandRow(pluginId, command) {
  const hasParams = command.params.length > 0
  const button = h('button', {
    class: `command-row${hasParams ? '' : ' command-row--direct'}`,
    type: 'button',
    title: command.description,
    dataset: { pluginId, command: command.name, hasParams: hasParams ? '1' : '0' },
    attrs: hasParams ? { 'aria-expanded': 'false' } : {}
  },
    h('span', { class: 'command-row__icon' }, icon(hasParams ? 'chevron-down' : 'play')),
    h('span', { class: 'command-row__body' },
      h('span', { class: 'command-row__name', text: command.usage }),
      h('span', { class: 'command-row__desc', text: command.description })
    )
  )
  if (hasParams) button.appendChild(icon('chevron-down', 'icon command-row__chevron'))
  return button
}

function buildPlugin(plugin) {
  const commands = (plugin.commands || []).filter((command) => !command.hidden)
  const section = h('section', { class: 'plugin', dataset: { pluginId: plugin.id } })
  const title = h('div', { class: 'plugin__title' },
    h('h3', {}, h('span', { text: plugin.name }), h('span', { class: 'plugin__version', text: `v${plugin.version}` })),
    plugin.description ? h('p', { class: 'plugin__desc', text: plugin.description }) : null
  )
  section.appendChild(h('header', { class: 'plugin__head' },
    h('span', { class: 'plugin__icon' }, icon(PLUGIN_ICONS[plugin.id] || 'plug')),
    title
  ))

  if (plugin.widget?.endpoint) {
    section.appendChild(h('div', {
      class: 'plugin__widget',
      hidden: true,
      dataset: { widgetEndpoint: plugin.widget.endpoint },
      attrs: { 'aria-label': `${plugin.widget.label || 'Состояние'}: ${plugin.name}` }
    }))
  }

  if (commands.length) {
    section.appendChild(h('div', { class: 'plugin__commands' }, ...commands.map((command) => buildCommandRow(plugin.id, command))))
  } else {
    section.appendChild(h('p', { class: 'plugin__desc', text: 'У плагина пока нет команд для панели.' }))
  }
  return section
}

export function renderPlugins() {
  refs.pluginCount.textContent = String(store.plugins.length)
  if (!store.plugins.length) {
    replace(refs.pluginList, h('p', { class: 'plugins-empty', text: 'Плагины не загружены. Проверьте каталог plugins/ и сообщения в логе сервера.' }))
    updatePluginsAvailability()
    return
  }
  const fragment = document.createDocumentFragment()
  for (const plugin of store.plugins) fragment.appendChild(buildPlugin(plugin))
  replace(refs.pluginList, fragment)
  updatePluginsAvailability()
  void refreshWidgets()
}

export function updatePluginsAvailability() {
  const available = targetBots().length > 0
  const targetBot = getTargetBot()
  const label = currentTargetName()

  for (const row of refs.pluginList.querySelectorAll('.command-row')) row.disabled = !available
  for (const button of refs.pluginList.querySelectorAll('.command-form button[type="submit"]')) button.disabled = !available
  for (const node of refs.pluginList.querySelectorAll('[data-target-label]')) node.textContent = label

  let notice = ''
  if (!store.bots.length) notice = 'В флоте пока нет ботов. Добавьте бота, чтобы действия стали доступны.'
  else if (targetBot && targetBot.status !== 'online') notice = `Бот «${targetBot.name}» не в сети. Подключите его или выберите другого получателя в верхней строке.`
  else if (!available) notice = 'Ни один бот не в сети. Подключите бота, чтобы выполнять действия.'
  refs.pluginsNotice.hidden = !notice
  refs.pluginsNotice.textContent = notice
}

// ----------------------------------------------------------------- actions

function closeForm(form) {
  if (!form) return
  const row = form.previousElementSibling
  if (row?.classList.contains('command-row')) row.setAttribute('aria-expanded', 'false')
  form.remove()
}

function closeAllForms() {
  for (const form of [...refs.pluginList.querySelectorAll('.command-form')]) closeForm(form)
}

function collectParams(form, command) {
  const params = {}
  for (const param of command.params) {
    const field = form.elements.namedItem(param.name)
    if (!field) continue
    if (param.type === 'boolean') {
      params[param.name] = Boolean(field.checked)
      continue
    }
    const value = field.value
    if (value === '' && !param.required) continue
    params[param.name] = value
  }
  return params
}

function successMessage(result) {
  const count = result.results.length
  if (count === 1) return result.results[0].message
  const failed = result.results.filter((item) => !item.ok).length
  const succeeded = count - failed
  if (failed === 0) return `Готово у ${succeeded} ${plural(succeeded, ['бота', 'ботов', 'ботов'])}`
  return `Выполнено у ${succeeded} из ${count}; ошибок: ${failed}`
}

async function runAction(pluginId, commandName, params, { trigger, form } = {}) {
  if (!targetBots().length) {
    toast('Сначала подключите бота или выберите того, кто в сети.', 'warn')
    return false
  }
  if (trigger) {
    trigger.disabled = true
    trigger.classList.add('is-busy')
  }
  try {
    const result = await api.executeAction({ pluginId, command: commandName, target: store.target, params })
    const failed = result.results.filter((item) => !item.ok)
    if (result.ok) toast(successMessage(result), 'success', 3800)
    else if (failed.length === result.results.length) toast(failed[0]?.message || 'Команда не выполнена', 'error', 6000)
    else toast(successMessage(result), 'warn', 6000)
    if (form) closeForm(form)
    void refreshWidgets()
    return result.ok
  } catch (error) {
    if (error?.status === 401) {
      onUnauthorized()
      return false
    }
    toastFromError(error, 'Не удалось выполнить действие')
    return false
  } finally {
    if (trigger) {
      trigger.disabled = false
      trigger.classList.remove('is-busy')
    }
    updatePluginsAvailability()
  }
}

export function initPlugins({ onUnauthorized: unauthorizedHandler } = {}) {
  if (typeof unauthorizedHandler === 'function') onUnauthorized = unauthorizedHandler

  refs.pluginList.addEventListener('click', (event) => {
    const row = event.target.closest('.command-row')
    if (!row || row.disabled) return
    const { pluginId, command: commandName, hasParams } = row.dataset
    const { command } = findCommand(pluginId, commandName)
    if (!command) return

    if (hasParams !== '1') {
      void runAction(pluginId, commandName, {}, { trigger: row })
      return
    }

    const next = row.nextElementSibling
    if (next?.classList?.contains('command-form') && next.dataset.command === commandName && next.dataset.pluginId === pluginId) {
      closeForm(next)
      return
    }
    closeAllForms()
    row.setAttribute('aria-expanded', 'true')
    const form = buildForm(pluginId, command)
    row.insertAdjacentElement('afterend', form)
    const field = form.querySelector('input:not([type="checkbox"]), select, input[type="checkbox"]')
    field?.focus({ preventScroll: true })
  })

  refs.pluginList.addEventListener('submit', (event) => {
    const form = event.target.closest('.command-form')
    if (!form) return
    event.preventDefault()
    if (form.dataset.busy === '1') return
    const { pluginId, command: commandName } = form.dataset
    const { command } = findCommand(pluginId, commandName)
    if (!command) return
    const params = collectParams(form, command)
    const trigger = form.querySelector('button[type="submit"]')
    form.dataset.busy = '1'
    void runAction(pluginId, commandName, params, { trigger, form }).finally(() => {
      delete form.dataset.busy
    })
  })
}
