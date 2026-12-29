import { loadConfig } from '../src/config.js'
import { createLogger } from '../src/logger.js'
import { createRuntime } from '../src/runtime.js'

/** Boots an isolated runtime on an ephemeral port with silent logging. */
export async function startTestRuntime(env = {}) {
  const config = loadConfig({
    PORT: '3000',
    HOST: '127.0.0.1',
    PANEL_PASSWORD: '',
    LOG_LEVEL: 'silent',
    ...env
  })
  const logger = createLogger({ level: 'silent' })
  const runtime = await createRuntime({ config, logger })
  const address = await runtime.listen(0, '127.0.0.1')
  return {
    runtime,
    config,
    logger,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => runtime.close()
  }
}

export async function http(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (cookie) headers.cookie = cookie
  const response = await fetch(baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  let data = null
  if ((response.headers.get('content-type') || '').includes('application/json')) data = await response.json()
  return { status: response.status, headers: response.headers, data, response }
}

export async function waitFor(probe, { timeout = 8000, interval = 40, label = 'condition' } = {}) {
  const startedAt = Date.now()
  let lastError
  while (Date.now() - startedAt < timeout) {
    try {
      const value = await probe()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`)
}
