export const store = {
  config: null,
  bots: [],
  feed: [],
  plugins: [],
  pluginErrors: [],
  target: 'all',
  feedFilter: 'all',
  socketConnected: false
}

export function getBot(id) {
  return store.bots.find((bot) => bot.id === id) || null
}

export function getTargetBot() {
  return store.target === 'all' ? null : getBot(store.target)
}

export function onlineBots() {
  return store.bots.filter((bot) => bot.status === 'online')
}

/** Online bots that the current top-bar target points at. */
export function targetBots() {
  if (store.target === 'all') return onlineBots()
  const bot = getTargetBot()
  return bot && bot.status === 'online' ? [bot] : []
}

export function upsertBot(bot) {
  const index = store.bots.findIndex((item) => item.id === bot.id)
  if (index === -1) store.bots.push(bot)
  else store.bots[index] = bot
}

export function avoidMissingTarget() {
  if (store.target !== 'all' && !getBot(store.target)) store.target = 'all'
}
