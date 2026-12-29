import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { loadConfig } from './config.js'
import { createLogger } from './logger.js'
import { CommandRegistry } from './commandRegistry.js'
import { BotManager } from './botManager.js'
import { CommandService } from './commandService.js'
import { PluginManager } from './pluginManager.js'
import { createApp } from './app.js'

/** Wires configuration, plugins, bots, HTTP and Socket.IO into one runtime. */
export async function createRuntime({ config = loadConfig(), logger = createLogger({ level: config.logLevel }) } = {}) {
  const registry = new CommandRegistry(logger)
  const botManager = new BotManager({ config, logger })
  const pluginManager = new PluginManager({ pluginsDir: config.pluginsDir, registry, logger, disabled: config.disabledPlugins })
  const commandService = new CommandService({ config, logger, bots: botManager, registry })
  const services = { config, logger, bots: botManager, commands: commandService, plugins: pluginManager, registry }

  pluginManager.setServices(services)
  botManager.setServices(services)
  commandService.setServices(services)
  await pluginManager.loadAll()

  const { app, auth, publicConfig } = createApp({ config, logger, services })
  services.publicConfig = publicConfig

  const httpServer = createServer(app)
  const io = new Server(httpServer, {
    serveClient: true,
    pingInterval: 25_000,
    pingTimeout: 20_000
  })

  io.use((socket, next) => {
    if (!auth.enabled || auth.verifyToken(auth.tokenFromRequest({ headers: socket.handshake.headers }))) return next()
    const error = new Error('unauthorized')
    error.data = { code: 'unauthorized' }
    return next(error)
  })

  botManager.on('bot:update', (bot) => io.emit('bot:update', bot))
  botManager.on('bot:remove', (id) => io.emit('bot:remove', id))
  botManager.on('feed', (item) => io.emit('feed:item', item))
  botManager.on('stats', (payload) => io.emit('stats:tick', payload))

  io.on('connection', (socket) => {
    logger.debug(`WebSocket подключён: ${socket.id}`)
    socket.emit('server:hello', { ts: Date.now() })
    socket.on('disconnect', (reason) => logger.debug(`WebSocket отключён: ${socket.id} (${reason})`))
  })

  botManager.startStatsLoop()
  let closed = false

  return {
    config,
    logger,
    services,
    registry,
    botManager,
    pluginManager,
    commandService,
    app,
    httpServer,
    io,
    auth,

    async listen(port = config.port, host = config.host) {
      if (closed) throw new Error('Runtime уже остановлен')
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          httpServer.off('listening', onListening)
          reject(error)
        }
        const onListening = () => {
          httpServer.off('error', onError)
          resolve()
        }
        httpServer.once('error', onError)
        httpServer.once('listening', onListening)
        httpServer.listen(port, host)
      })
      const address = httpServer.address()
      if (address && typeof address === 'object') return { host: address.address, port: address.port }
      return { host, port }
    },

    async close() {
      if (closed) return
      closed = true
      botManager.shutdown()
      io.disconnectSockets(true)
      await new Promise((resolve) => io.close(() => resolve()))
      if (httpServer.listening) {
        httpServer.closeAllConnections?.()
        await new Promise((resolve) => httpServer.close(() => resolve()))
      }
    }
  }
}
