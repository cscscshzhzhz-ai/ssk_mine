export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network_error', details } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

async function request(path, { method = 'GET', body, signal } = {}) {
  let response
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiError('Нет связи с сервером панели. Проверьте, что npm start всё ещё работает.', { code: 'network_error' })
  }

  const contentType = response.headers.get('content-type') || ''
  let data = null
  if (contentType.includes('application/json')) {
    try {
      data = await response.json()
    } catch {
      data = null
    }
  }

  if (!response.ok) {
    const error = data?.error
    throw new ApiError(error?.message || `Сервер ответил ошибкой ${response.status}`, {
      status: response.status,
      code: error?.code || 'request_failed',
      details: error?.details
    })
  }
  return data
}

export const api = {
  authStatus: () => request('/api/auth/status'),
  login: (password) => request('/api/auth/login', { method: 'POST', body: { password } }),
  logout: () => request('/api/auth/logout', { method: 'POST', body: {} }),
  getState: () => request('/api/state'),
  createBot: (payload) => request('/api/bots', { method: 'POST', body: payload }),
  connectBot: (id) => request(`/api/bots/${encodeURIComponent(id)}/connect`, { method: 'POST', body: {} }),
  disconnectBot: (id) => request(`/api/bots/${encodeURIComponent(id)}/disconnect`, { method: 'POST', body: {} }),
  deleteBot: (id) => request(`/api/bots/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendCommand: ({ target, input }) => request('/api/command', { method: 'POST', body: { target, input } }),
  executeAction: ({ pluginId, command, target, params }) => request(
    `/api/actions/${encodeURIComponent(pluginId)}/${encodeURIComponent(command)}`,
    { method: 'POST', body: { target, params } }
  ),
  getWidget: (endpoint, botId) => {
    const url = new URL(endpoint, window.location.origin)
    if (botId) url.searchParams.set('botId', botId)
    return request(`${url.pathname}${url.search}`)
  }
}
