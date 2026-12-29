import { api } from './api.js'
import { getBot, store, upsertBot, avoidMissingTarget } from './store.js'
import {
  appendFeedItem, refs, renderAll, renderChrome, renderFeed, renderFleet, renderOverview,
  renderTargetSelect, scrollFeedToBottom, setSocketState, showApp, showBoot, showLogin,
  updateComposer, updateLiveStats
} from './ui.js'
import { initPlugins, refreshWidgets, renderPlugins, updatePluginsAvailability } from './plugins.js'
import { toast, toastFromError } from './toasts.js'

let socket = null
let socketWasDisconnected = false
let composerBusy = false
let historyCursor = -1
const inputHistory = []
const FEED_LIMIT = 500

// ------------------------------------------------------------------ helpers

function resetStore() {
  store.config = null
  store.bots = []
  store.feed = []
  store.plugins = []
  store.pluginErrors = []
  store.target = 'all'
  store.feedFilter = 'all'
  store.socketConnected = false
}

function applyState(data) {
  store.config = data.config
  store.bots = Array.isArray(data.bots) ? data.bots : []
  store.feed = Array.isArray(data.feed) ? data.feed.slice(-FEED_LIMIT) : []
  store.plugins = Array.isArray(data.plugins) ? data.plugins : []
  store.pluginErrors = Array.isArray(data.pluginErrors) ? data.pluginErrors : []
  avoidMissingTarget()
  fillStaticData()
}

function handleUnauthorized() {
  disconnectSocket()
  if (refs.addBotDialog.open) refs.addBotDialog.close()
  showLogin()
}

function refreshViews({ plugins = false, widgets = true } = {}) {
  renderChrome()
  renderTargetSelect()
  renderFleet()
  renderOverview()
  updateComposer()
  if (plugins) renderPlugins()
  else updatePluginsAvailability()
  if (widgets) void refreshWidgets()
}

function setTarget(value) {
  store.target = value !== 'all' && getBot(value) ? value : 'all'
  refreshViews({ plugins: false, widgets: true })
}

// --------------------------------------------------------------------- auth

function setLoginError(message) {
  refs.loginError.textContent = message || ''
  refs.loginError.hidden = !message
}

function setLoginBusy(busy) {
  refs.loginSubmit.disabled = busy
  refs.loginSubmit.classList.toggle('is-busy', busy)
  const label = refs.loginSubmit.querySelector('span')
  if (label) label.textContent = busy ? 'Вхожу…' : 'Войти в панель'
}

async function loadStateAndEnter() {
  const data = await api.getState()
  applyState(data)
  renderAll()
  renderPlugins()
  showApp()
  connectSocket()
}

async function boot() {
  showBoot()
  try {
    const status = await api.authStatus()
    if (status.authRequired && !status.authenticated) {
      showLogin()
      return
    }
    await loadStateAndEnter()
  } catch (error) {
    if (error?.status === 401) {
      showLogin()
      return
    }
    showLogin()
    setLoginError(error?.message || 'Не удалось загрузить панель')
  }
}

refs.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const password = refs.loginPassword.value
  if (!password) {
    setLoginError('Введите пароль панели')
    refs.loginPassword.focus()
    return
  }
  setLoginError('')
  setLoginBusy(true)
  try {
    await api.login(password)
    refs.loginPassword.value = ''
    await loadStateAndEnter()
  } catch (error) {
    setLoginError(error?.message || 'Не удалось войти')
    refs.loginPassword.select()
  } finally {
    setLoginBusy(false)
  }
})

refs.logoutBtn.addEventListener('click', async () => {
  try {
    await api.logout()
  } catch {
    // The cookie is cleared server-side; local logout should still work offline.
  }
  disconnectSocket()
  resetStore()
  setLoginError('')
  showLogin()
})

// ------------------------------------------------------------------- socket

function disconnectSocket() {
  if (!socket) return
  socket.removeAllListeners()
  socket.disconnect()
  socket = null
}

function connectSocket() {
  disconnectSocket()
  if (typeof window.io !== 'function') {
    setSocketState(false)
    toast('Клиент Socket.IO не загрузился — живая лента недоступна. Обновите страницу.', 'error', 6000)
    return
  }

  socketWasDisconnected = false
  socket = window.io({ withCredentials: true })

  socket.on('connect', async () => {
    setSocketState(true)
    if (socketWasDisconnected) {
      socketWasDisconnected = false
      try {
        const data = await api.getState()
        applyState(data)
        renderAll()
        renderPlugins()
      } catch (error) {
        if (error?.status === 401) handleUnauthorized()
      }
    }
  })

  socket.on('disconnect', () => {
    socketWasDisconnected = true
    setSocketState(false)
  })

  socket.on('connect_error', (error) => {
    setSocketState(false)
    if (error?.message === 'unauthorized' || error?.data?.code === 'unauthorized') handleUnauthorized()
  })

  socket.on('bot:update', (bot) => {
    if (!bot?.id) return
    upsertBot(bot)
    avoidMissingTarget()
    refreshViews({ plugins: false, widgets: true })
  })

  socket.on('bot:remove', (id) => {
    store.bots = store.bots.filter((bot) => bot.id !== id)
    avoidMissingTarget()
    refreshViews({ plugins: false, widgets: true })
  })

  socket.on('feed:item', (item) => {
    if (!item?.id) return
    store.feed.push(item)
    if (store.feed.length > FEED_LIMIT) store.feed.splice(0, store.feed.length - FEED_LIMIT)
    appendFeedItem(item)
  })

  socket.on('stats:tick', (payload) => {
    updateLiveStats(payload)
  })
}

// ----------------------------------------------------------------- composer

function rememberInput(input) {
  if (inputHistory[inputHistory.length - 1] !== input) inputHistory.push(input)
  if (inputHistory.length > 60) inputHistory.shift()
  historyCursor = -1
}

async function sendFromComposer() {
  if (composerBusy) return
  if (!store.config) return
  const input = refs.commandInput.value
  if (!input.trim()) {
    toast('Введите сообщение или команду', 'warn', 2600)
    refs.commandInput.focus()
    return
  }
  if (store.bots.length === 0) {
    toast('Флот пуст — сначала добавьте бота.', 'warn')
    return
  }

  composerBusy = true
  refs.commandSend.disabled = true
  refs.commandSend.classList.add('is-busy')
  try {
    const result = await api.sendCommand({ target: store.target, input })
    const failed = (result.results || []).filter((item) => !item.ok)
    if (result.ok) {
      rememberInput(input.trim())
      refs.commandInput.value = ''
      refs.commandInput.focus()
    } else if (failed.length) {
      toast(failed[0].message || 'Команда не выполнена', result.results.every((item) => !item.ok) ? 'error' : 'warn', 6000)
      if (failed.length === result.results.length) rememberInput(input.trim())
    }
    void refreshWidgets()
  } catch (error) {
    if (error?.status === 401) {
      handleUnauthorized()
      return
    }
    toastFromError(error, 'Не удалось отправить команду')
  } finally {
    composerBusy = false
    refs.commandSend.classList.remove('is-busy')
    updateComposer()
  }
}

refs.commandBar.addEventListener('submit', (event) => {
  event.preventDefault()
  void sendFromComposer()
})

refs.commandInput.addEventListener('input', () => {
  historyCursor = -1
})

refs.commandInput.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowUp') {
    if (!inputHistory.length) return
    event.preventDefault()
    historyCursor = historyCursor === -1 ? inputHistory.length - 1 : Math.max(0, historyCursor - 1)
    refs.commandInput.value = inputHistory[historyCursor]
    refs.commandInput.setSelectionRange(refs.commandInput.value.length, refs.commandInput.value.length)
  } else if (event.key === 'ArrowDown') {
    if (historyCursor === -1) return
    event.preventDefault()
    historyCursor += 1
    if (historyCursor >= inputHistory.length) {
      historyCursor = -1
      refs.commandInput.value = ''
    } else {
      refs.commandInput.value = inputHistory[historyCursor]
      refs.commandInput.setSelectionRange(refs.commandInput.value.length, refs.commandInput.value.length)
    }
  } else if (event.key === 'Escape') {
    refs.commandInput.value = ''
    historyCursor = -1
  }
})

refs.targetSelect.addEventListener('change', () => {
  setTarget(refs.targetSelect.value)
})

// --------------------------------------------------------------------- feed

for (const button of refs.feedFilters) {
  button.addEventListener('click', () => {
    const filter = button.dataset.feedFilter
    if (!['all', 'chat', 'commands'].includes(filter)) return
    store.feedFilter = filter
    for (const item of refs.feedFilters) item.classList.toggle('is-active', item === button)
    renderFeed()
  })
}

refs.feedJump.addEventListener('click', () => scrollFeedToBottom())
refs.feed.addEventListener('scroll', () => {
  const atBottom = refs.feed.scrollHeight - refs.feed.scrollTop - refs.feed.clientHeight < 60
  if (atBottom) refs.feedJump.hidden = true
})

for (const chip of refs.quickCommands) {
  chip.addEventListener('click', () => {
    refs.commandInput.value = chip.dataset.quickCommand || ''
    historyCursor = -1
    refs.commandInput.focus()
    refs.commandInput.setSelectionRange(refs.commandInput.value.length, refs.commandInput.value.length)
  })
}

// --------------------------------------------------------------------- bots

async function onBotAction(action, id, button) {
  const bot = getBot(id)
  if (!bot) return
  if (action === 'remove') {
    if (!window.confirm(`Удалить бота «${bot.name}»? Он будет отключён и исчезнет из панели.`)) return
  }
  button.disabled = true
  button.classList.add('is-busy')
  try {
    if (action === 'connect') {
      const { bot: updated } = await api.connectBot(id)
      upsertBot(updated)
      refreshViews({ plugins: false, widgets: true })
    } else if (action === 'disconnect') {
      const { bot: updated } = await api.disconnectBot(id)
      upsertBot(updated)
      refreshViews({ plugins: false, widgets: true })
    } else if (action === 'remove') {
      await api.deleteBot(id)
      store.bots = store.bots.filter((item) => item.id !== id)
      avoidMissingTarget()
      refreshViews({ plugins: false, widgets: true })
      toast(`Бот «${bot.name}» удалён`, 'success', 3200)
    }
  } catch (error) {
    if (error?.status === 401) {
      handleUnauthorized()
      return
    }
    toastFromError(error, 'Не удалось выполнить действие с ботом')
  } finally {
    button.disabled = false
    button.classList.remove('is-busy')
  }
}

refs.botList.addEventListener('click', (event) => {
  const addButton = event.target.closest('[data-open-add-bot]')
  if (addButton) {
    openAddBotDialog()
    return
  }
  const selectButton = event.target.closest('[data-select-bot]')
  if (selectButton) {
    setTarget(selectButton.dataset.selectBot)
    return
  }
  const actionButton = event.target.closest('[data-bot-action]')
  if (actionButton) void onBotAction(actionButton.dataset.botAction, actionButton.dataset.botId, actionButton)
})

// ---------------------------------------------------------------- add dialog

function setAddBotError(message) {
  refs.addBotError.textContent = message || ''
  refs.addBotError.hidden = !message
}

function setAddBotBusy(busy) {
  refs.addBotSubmit.disabled = busy
  refs.addBotSubmit.classList.toggle('is-busy', busy)
  const label = refs.addBotSubmit.querySelector('span')
  if (label) label.textContent = busy ? 'Запускаю…' : 'Запустить бота'
}

function authMode() {
  return refs.addBotForm.elements.auth.value === 'microsoft' ? 'microsoft' : 'offline'
}

function syncAuthFields() {
  const microsoft = authMode() === 'microsoft'
  refs.usernameLabel.textContent = microsoft ? 'Профиль Microsoft (обычно email)' : 'Ник в Minecraft'
  refs.usernameHint.textContent = microsoft
    ? 'Ключ для кэша аккаунта. При первом входе панель покажет код — откройте ссылку Microsoft и подтвердите вход.'
    : '3–16 латинских букв, цифр или «_». Для offline-сервера ник занимает бот.'
  const username = refs.addBotForm.elements.username
  username.placeholder = microsoft ? 'you@example.com' : 'Bot_Miner_1'
  username.maxLength = microsoft ? 254 : 16
}

function openAddBotDialog() {
  if (!store.config) return
  if (refs.addBotDialog.open) return
  const form = refs.addBotForm
  form.reset()
  form.elements.name.value = ''
  form.elements.username.value = ''
  form.elements.host.value = store.config.defaultHost
  form.elements.port.value = String(store.config.defaultPort)
  form.elements.version.value = store.config.defaultVersion
  form.elements.auth.value = 'offline'
  syncAuthFields()
  setAddBotError('')
  setAddBotBusy(false)
  refs.addBotDialog.showModal()
  setTimeout(() => form.elements.username.focus(), 40)
}

function closeAddBotDialog() {
  if (refs.addBotDialog.open) refs.addBotDialog.close()
}

refs.addBotBtn.addEventListener('click', openAddBotDialog)
refs.addBotClose.addEventListener('click', closeAddBotDialog)
refs.addBotCancel.addEventListener('click', closeAddBotDialog)
refs.addBotDialog.addEventListener('click', (event) => {
  if (event.target === refs.addBotDialog) closeAddBotDialog()
})
refs.addBotDialog.addEventListener('cancel', () => setAddBotBusy(false))
refs.addBotDialog.addEventListener('close', () => {
  setAddBotBusy(false)
  setAddBotError('')
})

refs.addBotForm.addEventListener('change', (event) => {
  if (event.target?.name === 'auth') syncAuthFields()
})

refs.addBotForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (refs.addBotSubmit.disabled) return
  const form = refs.addBotForm
  const payload = {
    name: form.elements.name.value.trim(),
    username: form.elements.username.value.trim(),
    host: form.elements.host.value.trim(),
    port: Number.parseInt(form.elements.port.value, 10),
    version: form.elements.version.value.trim(),
    auth: authMode()
  }
  setAddBotError('')
  if (!payload.username) {
    setAddBotError(payload.auth === 'microsoft' ? 'Укажите профиль Microsoft' : 'Укажите ник бота в Minecraft')
    form.elements.username.focus()
    return
  }
  if (!payload.host) {
    setAddBotError('Укажите адрес сервера Minecraft')
    form.elements.host.focus()
    return
  }
  if (!Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535) {
    setAddBotError('Порт должен быть целым числом от 1 до 65535')
    form.elements.port.focus()
    return
  }
  if (!payload.version) {
    setAddBotError('Укажите версию Minecraft, например 1.21.11')
    form.elements.version.focus()
    return
  }

  setAddBotBusy(true)
  try {
    const { bot } = await api.createBot(payload)
    upsertBot(bot)
    refs.addBotDialog.close()
    setTarget(bot.id)
    toast(`Бот «${bot.name}» добавлен и подключается`, 'success', 3600)
  } catch (error) {
    if (error?.status === 401) {
      handleUnauthorized()
      return
    }
    setAddBotError(error?.message || 'Не удалось добавить бота')
  } finally {
    setAddBotBusy(false)
  }
})

// ---------------------------------------------------------------------- init

function fillStaticData() {
  // Filled again after every state load because versions can differ per server build.
  const config = store.config
  if (!config) return
  refs.versionList.replaceChildren(...config.versions.map((version) => {
    const option = document.createElement('option')
    option.value = version
    return option
  }))
}

initPlugins({ onUnauthorized: handleUnauthorized })
void boot()
