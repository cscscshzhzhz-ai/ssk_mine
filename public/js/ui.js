import {
  clear, dimensionLabel, formatClock, formatDuration, formatNumber, h, icon, initials,
  plural, replace, safeHttpUrl, statusFor
} from './dom.js'
import { getBot, getTargetBot, onlineBots, store, targetBots } from './store.js'

export const refs = {
  boot: document.getElementById('boot'),
  login: document.getElementById('login-screen'),
  loginForm: document.getElementById('login-form'),
  loginPassword: document.getElementById('login-password'),
  loginError: document.getElementById('login-error'),
  loginSubmit: document.getElementById('login-submit'),
  app: document.getElementById('app'),
  commandBar: document.getElementById('command-bar'),
  commandInput: document.getElementById('command-input'),
  commandSend: document.getElementById('command-send'),
  commandHint: document.getElementById('command-hint'),
  targetSelect: document.getElementById('target-select'),
  topbar: document.querySelector('.topbar'),
  onlineCount: document.getElementById('online-count'),
  versionChip: document.getElementById('version-chip'),
  logoutBtn: document.getElementById('logout-btn'),
  addBotBtn: document.getElementById('add-bot-btn'),
  fleetCount: document.getElementById('fleet-count'),
  botList: document.getElementById('bot-list'),
  fleetWarnings: document.getElementById('fleet-warnings'),
  overview: document.getElementById('overview'),
  feed: document.getElementById('feed'),
  feedJump: document.getElementById('feed-jump'),
  feedFilters: [...document.querySelectorAll('[data-feed-filter]')],
  quickCommands: [...document.querySelectorAll('[data-quick-command]')],
  pluginCount: document.getElementById('plugin-count'),
  pluginList: document.getElementById('plugin-list'),
  pluginsNotice: document.getElementById('plugins-notice'),
  pluginsHint: document.getElementById('plugins-hint'),
  footerVersion: document.getElementById('footer-version'),
  socketState: document.getElementById('socket-state'),
  addBotDialog: document.getElementById('add-bot-dialog'),
  addBotForm: document.getElementById('add-bot-form'),
  addBotError: document.getElementById('add-bot-error'),
  addBotClose: document.getElementById('add-bot-close'),
  addBotCancel: document.getElementById('add-bot-cancel'),
  addBotSubmit: document.getElementById('add-bot-submit'),
  addBotTitle: document.getElementById('add-bot-title'),
  usernameLabel: document.getElementById('username-label'),
  usernameHint: document.getElementById('username-hint'),
  versionList: document.getElementById('version-list')
}

// ------------------------------------------------------------------- views

export function showBoot() {
  refs.boot.hidden = false
  refs.login.hidden = true
  refs.app.hidden = true
}

export function showLogin() {
  refs.boot.hidden = true
  refs.app.hidden = true
  refs.login.hidden = false
  if (refs.loginError) refs.loginError.hidden = true
  setTimeout(() => refs.loginPassword?.focus(), 30)
}

export function showApp() {
  refs.boot.hidden = true
  refs.login.hidden = true
  refs.app.hidden = false
}

// ------------------------------------------------------------------ chrome

export function setSocketState(connected) {
  store.socketConnected = connected
  replace(refs.socketState,
    h('i', { class: `dot ${connected ? 'dot--online' : 'dot--muted'}` }),
    h('span', { text: connected ? 'Поток на связи' : 'Поток переподключается…' })
  )
}

export function renderChrome() {
  const config = store.config
  if (!config) return
  refs.onlineCount.textContent = String(onlineBots().length)
  refs.fleetCount.textContent = `${store.bots.length} / ${config.maxBots}`
  refs.versionChip.textContent = `Minecraft ${config.defaultVersion}`
  refs.footerVersion.textContent = `v${config.appVersion}`
  refs.logoutBtn.hidden = !config.authRequired
  refs.pluginCount.textContent = String(store.plugins.length)
}

// ------------------------------------------------------------- target select

export function renderTargetSelect() {
  const select = refs.targetSelect
  const fragment = document.createDocumentFragment()
  const online = onlineBots().length
  fragment.appendChild(h('option', { value: 'all', text: `Все боты · ${online} в сети` }))
  for (const bot of store.bots) {
    const status = statusFor(bot)
    fragment.appendChild(h('option', { value: bot.id, text: `${bot.name} · ${status.label.toLowerCase()}` }))
  }
  replace(select, fragment)
  const exists = store.target === 'all' || store.bots.some((bot) => bot.id === store.target)
  if (!exists) store.target = 'all'
  select.value = store.target
  select.disabled = store.bots.length === 0
}

// ------------------------------------------------------------------- fleet

export function renderFleetWarnings() {
  const errors = store.pluginErrors || []
  refs.fleetWarnings.hidden = errors.length === 0
  if (!errors.length) {
    clear(refs.fleetWarnings)
    return
  }
  replace(refs.fleetWarnings,
    h('h3', {}, icon('alert'), h('span', { text: `Плагины с ошибками · ${errors.length}` })),
    ...errors.map((error) => h('p', { text: error }))
  )
}

function telemetryValue(label, value, stat) {
  return h('span', { title: `${label}: ${value}` }, icon(label === 'Здоровье' ? 'heart' : label === 'Еда' ? 'drumstick' : 'map-pin'),
    h('span', { class: 'telemetry-value', dataset: { stat }, text: value }))
}

export function buildBotCard(bot) {
  const status = statusFor(bot)
  const stats = bot.stats
  const online = bot.status === 'online' && stats
  const active = store.target === bot.id
  const isError = status.tone === 'error'
  const mcName = bot.mcUsername || bot.username
  const health = online && Number.isFinite(stats.health) ? Math.max(0, Math.min(20, stats.health)) : 0
  const healthText = online && Number.isFinite(stats.health) ? formatNumber(stats.health, 1) : '—'

  const avatar = h('span', { class: 'bot-card__avatar', attrs: { 'aria-hidden': 'true' }, text: initials(bot.name) })
  const title = h('span', { class: 'bot-card__title' },
    h('strong', { text: bot.name, title: bot.name }),
    h('span', { class: `status-pill status-pill--${status.tone}` }, h('i'), status.label)
  )
  const metaText = `@${mcName} · ${bot.host}:${bot.port}`
  const info = h('span', { class: 'bot-card__info' },
    title,
    h('span', { class: 'bot-card__meta', text: metaText, title: metaText })
  )
  const main = h('button', {
    class: 'bot-card__main',
    type: 'button',
    attrs: {
      'data-select-bot': bot.id,
      'aria-pressed': active ? 'true' : 'false',
      'aria-label': `Выбрать бота ${bot.name}`
    }
  }, avatar, info)

  const telemetry = online
    ? h('div', { class: 'bot-card__telemetry' },
        telemetryValue('Здоровье', formatNumber(stats.health, 1), 'health'),
        telemetryValue('Еда', formatNumber(stats.food, 1), 'food'),
        telemetryValue('Позиция', stats.position
          ? `${Math.floor(stats.position.x)} ${Math.floor(stats.position.y)} ${Math.floor(stats.position.z)}`
          : '—', 'position')
      )
    : h('div', { class: 'bot-card__telemetry' },
        h('span', {}, icon('bot'), `${bot.version} · ${bot.auth === 'microsoft' ? 'Microsoft' : 'Offline'}`),
        h('span', { class: 'telemetry-value', text: bot.status === 'offline' ? 'Не подключён' : 'Подключение…' })
      )

  const progress = h('progress', {
    class: `health__bar${health > 0 && health <= 6 ? ' is-low' : ''}`,
    max: 20,
    value: health,
    attrs: { 'data-health-bar': '', 'aria-label': `Здоровье: ${healthText} из 20`, 'aria-valuetext': `${healthText} из 20` }
  })
  const healthBlock = h('div', { class: 'health' },
    progress,
    h('span', {
      class: 'health__caption',
      dataset: { healthCaption: '' },
      text: online ? `Здоровье ${healthText} / 20` : status.label
    })
  )

  const actions = h('div', { class: 'bot-card__actions' })
  if (bot.status === 'online' || bot.status === 'connecting') {
    actions.appendChild(h('button', {
      class: 'icon-button',
      type: 'button',
      title: 'Отключить бота',
      attrs: { 'data-bot-action': 'disconnect', 'data-bot-id': bot.id, 'aria-label': `Отключить бота ${bot.name}` }
    }, icon('power')))
  } else {
    actions.appendChild(h('button', {
      class: 'btn btn--tiny btn--ghost',
      type: 'button',
      attrs: { 'data-bot-action': 'connect', 'data-bot-id': bot.id },
      title: bot.error ? 'Повторить подключение' : 'Подключить бота'
    }, icon('play'), h('span', { text: bot.error ? 'Повторить' : 'Подключить' })))
  }
  actions.appendChild(h('button', {
    class: 'icon-button icon-button--danger',
    type: 'button',
    title: 'Удалить бота',
    attrs: { 'data-bot-action': 'remove', 'data-bot-id': bot.id, 'aria-label': `Удалить бота ${bot.name}` }
  }, icon('trash')))

  const foot = h('div', { class: 'bot-card__foot' }, healthBlock, actions)
  const children = [main, telemetry, foot]

  if (bot.authPrompt) {
    const url = safeHttpUrl(bot.authPrompt.verificationUri)
    children.push(h('div', { class: 'bot-card__banner bot-card__banner--auth' },
      h('span', { text: 'Вход Microsoft, код:' }),
      h('code', { text: bot.authPrompt.userCode }),
      url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', title: 'Открыть страницу входа Microsoft' }, h('span', { text: 'Открыть' }), icon('external')) : null
    ))
  }
  if (bot.error && !online) {
    children.push(h('div', { class: 'bot-card__banner bot-card__banner--error', text: bot.error }))
  }

  return h('article', {
    class: `bot-card is-${isError ? 'error' : status.tone}${active ? ' is-active' : ''}`,
    dataset: { botCard: bot.id }
  }, children)
}

export function renderFleet() {
  const fragment = document.createDocumentFragment()
  if (!store.bots.length) {
    fragment.appendChild(h('div', { class: 'fleet-empty' },
      h('span', { class: 'fleet-empty__icon' }, icon('bot')),
      h('h3', { text: 'Флот пуст' }),
      h('p', { text: 'Добавьте первого бота, укажите адрес сервера Minecraft 1.21.11 — и он появится здесь вместе с чатом и командами.' }),
      h('button', { class: 'btn btn--primary btn--tiny', type: 'button', attrs: { 'data-open-add-bot': '' } }, icon('plus'), h('span', { text: 'Добавить первого бота' }))
    ))
  } else {
    for (const bot of store.bots) fragment.appendChild(buildBotCard(bot))
    fragment.appendChild(h('button', {
      class: 'add-bot-tile',
      type: 'button',
      attrs: { 'data-open-add-bot': '' }
    }, icon('plus'), h('span', { text: 'Добавить бота' })))
  }
  replace(refs.botList, fragment)
  renderFleetWarnings()
}

function findCard(id) {
  return [...refs.botList.querySelectorAll('[data-bot-card]')].find((card) => card.dataset.botId === id) || null
}

/** Patches only telemetry nodes so one-second stats ticks never steal focus. */
export function updateLiveStats(payload) {
  let overviewDirty = false
  for (const [id, data] of Object.entries(payload || {})) {
    const bot = getBot(id)
    if (!bot) continue
    bot.stats = data.stats || bot.stats
    if (data.mcUsername) bot.mcUsername = data.mcUsername
    const card = findCard(id)
    if (card && bot.stats) {
      const stats = bot.stats
      const health = Number.isFinite(stats.health) ? Math.max(0, Math.min(20, stats.health)) : 0
      const healthText = formatNumber(stats.health, 1)
      const setStat = (name, text) => {
        const node = card.querySelector(`[data-stat="${name}"]`)
        if (node) node.textContent = text
      }
      setStat('health', healthText)
      setStat('food', formatNumber(stats.food, 1))
      setStat('position', stats.position
        ? `${Math.floor(stats.position.x)} ${Math.floor(stats.position.y)} ${Math.floor(stats.position.z)}`
        : '—')
      const bar = card.querySelector('[data-health-bar]')
      if (bar) {
        bar.value = health
        bar.classList.toggle('is-low', health > 0 && health <= 6)
        bar.setAttribute('aria-valuetext', `${healthText} из 20`)
        bar.setAttribute('aria-label', `Здоровье: ${healthText} из 20`)
      }
      const caption = card.querySelector('[data-health-caption]')
      if (caption) caption.textContent = `Здоровье ${healthText} / 20`
    }
    if (store.target === id) overviewDirty = true
  }
  if (overviewDirty) renderOverview()
}

// ---------------------------------------------------------------- overview

function metric(label, value, titleValue = value) {
  return h('div', { class: 'overview__metric' },
    h('span', { text: label, title: label }),
    h('strong', { text: value, title: String(titleValue ?? value) })
  )
}

function renderFleetOverview() {
  const total = store.bots.length
  const online = onlineBots().length
  const connecting = store.bots.filter((bot) => bot.status === 'connecting').length
  const failed = store.bots.filter((bot) => bot.status === 'offline' && bot.error).length
  const intro = total
    ? `${online} ${plural(online, ['бот', 'бота', 'ботов'])} ${plural(online, ['готов', 'готовы', 'готовы'])} к работе. Команды из верхней строки применяются ко всем, кто сейчас в сети.`
    : 'Добавьте первого бота — он подключится к серверу Minecraft, а строка сверху станет общим чатом и пультом команд.'
  replace(refs.overview,
    h('div', { class: 'overview__intro' },
      h('p', { class: 'eyebrow', text: 'Сводка флота' }),
      h('h2', { text: total ? 'Пульт на связи' : 'Флот ещё пуст' }),
      h('p', { class: 'overview__lead', text: intro })
    ),
    h('div', { class: 'overview__big' },
      h('strong', { class: online ? '' : 'is-muted', text: String(online) }),
      h('span', {}, h('b', { text: `/ ${total}` }), h('em', { text: total ? 'в сети' : 'ботов' }))
    ),
    h('div', { class: 'overview__metrics' },
      metric('Подключаются', String(connecting)),
      metric('Ошибки входа', String(failed)),
      metric('Сервер по умолчанию', `${store.config.defaultHost}:${store.config.defaultPort}`)
    )
  )
}

function renderBotOverview(bot) {
  const status = statusFor(bot)
  const online = bot.status === 'online' && bot.stats
  const stats = bot.stats
  const mcName = bot.mcUsername || bot.username
  const authLabel = bot.auth === 'microsoft' ? 'Microsoft' : 'Offline'
  const lead = `@${mcName} · ${bot.host}:${bot.port} · ${bot.version} · ${authLabel}`

  let big
  let metrics
  if (online) {
    big = h('div', { class: 'overview__big' },
      h('strong', { text: formatNumber(stats.health, 1) }),
      h('span', {}, h('b', { text: '/ 20' }), h('em', { text: 'здоровье' }))
    )
    const position = stats.position
      ? `${formatNumber(stats.position.x, 1)} ${formatNumber(stats.position.y, 1)} ${formatNumber(stats.position.z, 1)}`
      : '—'
    metrics = [
      ['Еда', `${formatNumber(stats.food, 1)} / 20`],
      ['Позиция', position],
      ['Измерение', dimensionLabel(stats.dimension)],
      ['Пинг', stats.ping === null || stats.ping === undefined ? '—' : `${stats.ping} мс`],
      ['Сессия', formatDuration(stats.sessionSeconds)],
      ['Игроков рядом', String(stats.players ?? 0)]
    ]
  } else {
    big = h('div', { class: 'overview__big' },
      h('strong', { class: 'is-muted', text: bot.status === 'connecting' ? '···' : '—' }),
      h('span', {}, h('b', { text: status.label }), h('em', { text: 'статус' }))
    )
    metrics = [
      ['Состояние', status.label],
      ['Причина', bot.error || '—'],
      ['Сервер', `${bot.host}:${bot.port}`],
      ['Версия', bot.version],
      ['Вход', authLabel],
      ['Добавлен', new Date(bot.createdAt).toLocaleDateString('ru-RU')]
    ]
  }

  replace(refs.overview,
    h('div', { class: 'overview__intro' },
      h('p', { class: 'eyebrow', text: 'Выбранный бот' }),
      h('h2', {}, h('span', { text: bot.name }), h('span', { class: `status-pill status-pill--${status.tone}` }, h('i'), status.label)),
      h('p', { class: 'overview__lead', text: lead })
    ),
    big,
    h('div', { class: 'overview__metrics overview__metrics--six' }, ...metrics.map(([label, value]) => metric(label, value)))
  )
}

export function renderOverview() {
  if (!store.config) return
  const bot = getTargetBot()
  if (bot) renderBotOverview(bot)
  else renderFleetOverview()
}

// -------------------------------------------------------------------- feed

export function feedMatches(item, filter = store.feedFilter) {
  if (filter === 'all') return true
  if (filter === 'chat') return item.kind === 'chat'
  if (filter === 'commands') return item.kind === 'action' || item.kind === 'out'
  return true
}

function feedEmptyState() {
  const filter = store.feedFilter
  const copy = filter === 'chat'
    ? ['В чате пусто', 'Сообщения игроков и ботов появятся здесь, как только кто-нибудь что-нибудь напишет.']
    : filter === 'commands'
      ? ['Команд пока не было', 'Запустите действие в правой колонке или введите команду с «/» в верхней строке.']
      : ['Пока тихо', 'Здесь появятся сообщения чата, события ботов и результаты команд. Напишите что-нибудь в строку сверху — например, «привет» или /help.']
  return h('div', { class: 'feed-empty' },
    h('span', { class: 'feed-empty__icon' }, icon('terminal')),
    h('h3', { text: copy[0] }),
    h('p', { text: copy[1] })
  )
}

export function buildFeedItem(item) {
  const date = new Date(item.ts)
  const time = h('time', {
    class: 'feed-item__time',
    text: formatClock(item.ts),
    attrs: { datetime: date.toISOString(), title: date.toLocaleString('ru-RU') }
  })
  const meta = h('div', { class: 'feed-item__meta' })
  const content = h('div', { class: 'feed-item__content' })
  const botName = item.botName || (item.botId ? getBot(item.botId)?.name : null)
  if (botName) meta.appendChild(h('span', { class: 'feed-item__bot', text: botName }))

  const kind = ['chat', 'action', 'out', 'error', 'system'].includes(item.kind) ? item.kind : 'system'
  let isError = false

  if (kind === 'chat') {
    meta.appendChild(h('strong', { class: 'feed-item__author', text: item.author || 'игрок' }))
    content.appendChild(meta)
    content.appendChild(h('p', { class: 'feed-item__text', text: item.text }))
  } else if (kind === 'action') {
    isError = item.ok === false
    meta.appendChild(h('span', { class: 'feed-item__label', text: isError ? 'Ошибка команды' : 'Команда' }))
    content.appendChild(meta)
    const separator = item.text.indexOf(' → ')
    if (separator === -1) {
      content.appendChild(h('p', { class: 'feed-item__text', text: item.text }))
    } else {
      const command = item.text.slice(0, separator)
      const result = item.text.slice(separator + 3)
      content.appendChild(h('div', {},
        h('code', { class: 'feed-command', text: command }),
        h('span', { class: 'feed-arrow', text: '→' }),
        h('span', { class: 'feed-result', text: result })
      ))
    }
  } else if (kind === 'out') {
    meta.appendChild(h('span', { class: 'feed-item__label', text: item.text.startsWith('/') ? 'Сервер' : 'Чат' }))
    content.appendChild(meta)
    content.appendChild(h('p', { class: 'feed-item__text', text: item.text }))
  } else if (kind === 'error') {
    isError = true
    meta.appendChild(h('span', { class: 'feed-item__label', text: 'Ошибка' }))
    content.appendChild(meta)
    content.appendChild(h('p', { class: 'feed-item__text', text: item.text }))
  } else {
    meta.appendChild(h('span', { class: 'feed-item__label', text: 'Событие' }))
    content.appendChild(meta)
    content.appendChild(h('p', { class: 'feed-item__text', text: item.text }))
  }

  return h('div', {
    class: `feed-item feed-item--${kind}${isError ? ' is-error' : ''}`,
    dataset: { feedId: item.id }
  }, time, content)
}

export function renderFeed() {
  const items = store.feed.filter((item) => feedMatches(item))
  if (!items.length) {
    replace(refs.feed, feedEmptyState())
  } else {
    const fragment = document.createDocumentFragment()
    for (const item of items.slice(-500)) fragment.appendChild(buildFeedItem(item))
    replace(refs.feed, fragment)
    refs.feed.scrollTop = refs.feed.scrollHeight
  }
  refs.feedJump.hidden = true
}

export function appendFeedItem(item) {
  if (!feedMatches(item)) return
  const placeholder = refs.feed.querySelector('.feed-empty')
  if (placeholder) clear(refs.feed)
  const nearBottom = refs.feed.scrollHeight - refs.feed.scrollTop - refs.feed.clientHeight < 90
  refs.feed.appendChild(buildFeedItem(item))
  while (refs.feed.children.length > 500) refs.feed.firstElementChild.remove()
  if (nearBottom) {
    refs.feed.scrollTop = refs.feed.scrollHeight
    refs.feedJump.hidden = true
  } else {
    refs.feedJump.hidden = false
  }
}

export function scrollFeedToBottom() {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  refs.feed.scrollTo({ top: refs.feed.scrollHeight, behavior: reduce ? 'auto' : 'smooth' })
  refs.feedJump.hidden = true
}

// ---------------------------------------------------------------- composer

export function updateComposer() {
  if (!store.config) return
  const available = targetBots().length
  const targetBot = getTargetBot()
  refs.commandSend.disabled = available === 0
  refs.targetSelect.disabled = store.bots.length === 0

  let hint = 'Текст — в чат · «/команда» — плагинам · «//команда» или «/chat …» — серверу'
  let warning = false
  if (!store.bots.length) {
    hint = 'Флот пуст — добавьте бота, чтобы отправлять сообщения и команды'
    warning = true
  } else if (store.target === 'all' && available === 0) {
    hint = 'Ни один бот не в сети — подключите бота, чтобы отправлять сообщения и команды'
    warning = true
  } else if (targetBot && targetBot.status !== 'online') {
    hint = `Бот «${targetBot.name}» не в сети — подключите его или выберите другого получателя`
    warning = true
  }
  refs.commandHint.textContent = hint
  refs.commandHint.classList.toggle('is-warning', warning)
  refs.commandSend.title = available === 0 ? (targetBot ? `Бот «${targetBot.name}» не в сети` : 'Нет ботов в сети') : 'Отправить (Enter)'
}

export function renderAll() {
  renderChrome()
  renderTargetSelect()
  renderFleet()
  renderOverview()
  renderFeed()
  updateComposer()
}
