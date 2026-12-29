import express from 'express'
import path from 'node:path'
import { AuthService } from './auth.js'
import { AppError } from './errors.js'

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws: wss:"
].join('; ')

function sendError(res, status, code, message, details) {
  const payload = { error: { code, message } }
  if (details !== undefined) payload.error.details = details
  return res.status(status).json(payload)
}

export function createApp({ config, logger, services, auth: providedAuth } = {}) {
  if (!services?.bots || !services?.plugins || !services?.commands) throw new Error('createApp: services.bots/plugins/commands обязательны')

  const auth = providedAuth || new AuthService({
    password: config.panelPassword,
    secret: config.sessionSecret,
    ttlMs: config.sessionTtlMs,
    cookieName: config.cookieName
  })

  const app = express()
  app.disable('x-powered-by')
  if (config.trustProxy) app.set('trust proxy', 1)

  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store')
    next()
  })

  app.use(express.json({ limit: '64kb' }))

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.on('finish', () => logger.debug(`${req.method} ${req.originalUrl} -> ${res.statusCode}`))
    }
    next()
  })

  const publicConfig = () => ({
    appVersion: config.appVersion,
    authRequired: auth.enabled,
    maxBots: config.maxBots,
    defaultHost: config.mcHost,
    defaultPort: config.mcPort,
    defaultVersion: config.mcVersion,
    versions: services.bots.supportedVersions,
    chatLength: config.mcChatLength
  })

  // Public auth endpoints ---------------------------------------------------

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, name: 'botfabrik', version: config.appVersion, uptimeSeconds: Math.floor(process.uptime()) })
  })

  app.get('/api/auth/status', (req, res) => {
    res.json({ authRequired: auth.enabled, authenticated: auth.isAuthenticated(req) })
  })

  app.post('/api/auth/login', (req, res) => {
    if (!auth.enabled) return res.json({ ok: true, authRequired: false, authenticated: true })
    const ip = req.ip || req.socket.remoteAddress || 'unknown'
    const limit = auth.checkLoginAllowed(ip)
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfter))
      return sendError(res, 429, 'too_many_attempts', `Слишком много попыток входа. Повторите через ${limit.retryAfter} с.`)
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    if (!auth.verifyPassword(password)) {
      auth.recordLoginFailure(ip)
      return sendError(res, 401, 'invalid_password', 'Неверный пароль')
    }
    auth.resetLoginFailures(ip)
    res.setHeader('Set-Cookie', auth.cookieHeader(auth.issueToken(), { secure: req.secure }))
    return res.json({ ok: true, authRequired: true, authenticated: true })
  })

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', auth.clearCookieHeader({ secure: req.secure }))
    res.json({ ok: true })
  })

  // Authenticated API -------------------------------------------------------

  const api = express.Router()
  api.use((req, res, next) => {
    if (!auth.enabled || auth.isAuthenticated(req)) return next()
    return sendError(res, 401, 'unauthorized', 'Требуется вход в панель')
  })

  api.get('/state', (req, res) => {
    res.json({
      bots: services.bots.listPublic(),
      feed: services.bots.getFeed(),
      plugins: services.plugins.publicPlugins(),
      pluginErrors: services.plugins.errors.slice(),
      config: publicConfig(),
      serverTime: Date.now()
    })
  })

  api.get('/plugins', (req, res) => {
    res.json({ plugins: services.plugins.publicPlugins(), errors: services.plugins.errors.slice() })
  })

  api.post('/bots', (req, res) => {
    const bot = services.bots.create(req.body)
    res.status(201).json({ ok: true, bot })
  })

  api.post('/bots/:id/connect', (req, res) => {
    res.json({ ok: true, bot: services.bots.connect(req.params.id) })
  })

  api.post('/bots/:id/disconnect', (req, res) => {
    res.json({ ok: true, bot: services.bots.disconnect(req.params.id) })
  })

  api.delete('/bots/:id', (req, res) => {
    services.bots.remove(req.params.id)
    res.json({ ok: true })
  })

  api.post('/chat', async (req, res) => {
    const result = await services.commands.sendChat(req.body?.target, req.body?.message)
    res.json(result)
  })

  api.post('/command', async (req, res) => {
    const result = await services.commands.executeInput({ target: req.body?.target, input: req.body?.input, source: 'topbar' })
    res.json(result)
  })

  api.post('/actions/:pluginId/:command', async (req, res) => {
    const result = await services.commands.executeAction({
      pluginId: req.params.pluginId,
      command: req.params.command,
      target: req.body?.target,
      params: req.body?.params ?? {},
      source: 'panel'
    })
    res.json(result)
  })

  // Plugin routers are ordinary Express routers: /api/plugins/<id>/...
  for (const plugin of services.plugins.plugins) {
    if (plugin.router) api.use(`/plugins/${plugin.id}`, plugin.router)
  }

  api.use((req, res) => sendError(res, 404, 'not_found', `API-маршрут ${req.method} ${req.originalUrl} не найден`))
  app.use('/api', api)

  // Static UI ---------------------------------------------------------------

  app.use(express.static(config.publicDir, {
    index: 'index.html',
    etag: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
      else if (/[\\/]fonts[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800')
      else res.setHeader('Cache-Control', 'no-cache')
    }
  }))

  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && (req.headers.accept || '').includes('text/html')) {
      return res.sendFile(path.join(config.publicDir, 'index.html'))
    }
    return next()
  })

  app.use((req, res) => {
    if (req.path.startsWith('/api')) return sendError(res, 404, 'not_found', 'Маршрут не найден')
    return res.status(404).type('text/plain; charset=utf-8').send('404 — страница не найдена')
  })

  // Errors ------------------------------------------------------------------

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    let status = error instanceof AppError ? error.status : Number(error?.status || error?.statusCode || 500)
    let code = error instanceof AppError ? error.code : (status === 500 ? 'internal_error' : 'bad_request')
    let message = error instanceof AppError ? error.message : 'Внутренняя ошибка сервера'
    const details = error instanceof AppError ? error.details : undefined

    if (error?.type === 'entity.parse.failed') {
      status = 400
      code = 'invalid_json'
      message = 'Некорректный JSON в теле запроса'
    } else if (error?.type === 'entity.too.large') {
      status = 413
      code = 'payload_too_large'
      message = 'Слишком большой запрос (лимит 64 КБ)'
    } else if (!(error instanceof AppError) && status >= 400 && status < 500) {
      message = error?.message || 'Некорректный запрос'
    }

    if (status >= 500) logger.error(`Ошибка ${req.method} ${req.originalUrl}`, error)
    if (req.path.startsWith('/api')) return sendError(res, status, code, message, details)
    return res.status(status).type('text/plain; charset=utf-8').send(message)
  })

  return { app, auth, publicConfig }
}
