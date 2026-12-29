import { loadConfig } from './config.js'
import { createLogger } from './logger.js'
import { createRuntime } from './runtime.js'

const config = loadConfig()
const logger = createLogger({ level: config.logLevel })

let runtime
try {
  runtime = await createRuntime({ config, logger })
  const address = await runtime.listen()
  const shownHost = address.host === '0.0.0.0' || address.host === '::' ? '127.0.0.1' : address.host
  logger.info(`BotFabrik ${config.appVersion} запущен: http://${shownHost}:${address.port}`)

  if (!config.panelPassword) {
    logger.warn('PANEL_PASSWORD не задан: панель открыта без пароля. Задайте его в .env, если сервер доступен не только с localhost.')
  } else if (runtime.auth.generatedSecret) {
    logger.warn('SESSION_SECRET не задан: после перезапуска сервера придётся войти в панель заново.')
  }
  if (runtime.pluginManager.errors.length) {
    logger.warn(`Плагины с ошибками: ${runtime.pluginManager.errors.length}. Подробности — в логе выше и в /api/state (pluginErrors).`)
  }
  logger.info(`Сервер Minecraft по умолчанию: ${config.mcHost}:${config.mcPort}, версия ${config.mcVersion}`)
  logger.info(`Плагины: ${runtime.pluginManager.plugins.map((plugin) => plugin.id).join(', ') || 'нет'}`)
} catch (error) {
  logger.error('Не удалось запустить BotFabrik', error)
  process.exit(1)
}

let stopping = false
async function shutdown(signal) {
  if (stopping) return
  stopping = true
  logger.info(`Получен ${signal}, останавливаю ботов и сервер…`)
  try {
    await runtime.close()
    logger.info('Остановлено')
    process.exit(0)
  } catch (error) {
    logger.error('Ошибка при остановке', error)
    process.exit(1)
  }
}

process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))
process.on('unhandledRejection', (reason) => {
  logger.error('Необработанный rejected promise', reason)
})
