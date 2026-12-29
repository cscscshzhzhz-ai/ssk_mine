import crypto from 'node:crypto'

const digest = (value) => crypto.createHash('sha256').update(String(value)).digest()

export function parseCookies(header) {
  const cookies = {}
  if (typeof header !== 'string' || !header) return cookies
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    const name = part.slice(0, index).trim()
    if (!name) continue
    const raw = part.slice(index + 1).trim()
    try {
      cookies[name] = decodeURIComponent(raw)
    } catch {
      cookies[name] = raw
    }
  }
  return cookies
}

/**
 * Password gate for the panel. When PANEL_PASSWORD is empty the gate is off,
 * which is convenient for localhost development. Sessions are stateless HMAC
 * tokens, so restarting with a different SESSION_SECRET invalidates them.
 */
export class AuthService {
  constructor({ password = '', secret = '', ttlMs = 7 * 24 * 60 * 60 * 1000, cookieName = 'botfabrik_session', maxAttempts = 5, windowMs = 10 * 60 * 1000 } = {}) {
    this.enabled = Boolean(password)
    this._passwordDigest = digest(password)
    this._secret = secret || crypto.randomBytes(32).toString('hex')
    this.generatedSecret = !secret
    this.ttlMs = ttlMs
    this.cookieName = cookieName
    this.maxAttempts = maxAttempts
    this.windowMs = windowMs
    this._attempts = new Map()
  }

  verifyPassword(candidate) {
    if (typeof candidate !== 'string') return false
    const left = digest(candidate)
    const right = this._passwordDigest
    return left.length === right.length && crypto.timingSafeEqual(left, right)
  }

  _sign(payload) {
    return crypto.createHmac('sha256', this._secret).update(payload).digest('base64url')
  }

  issueToken(now = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ exp: now + this.ttlMs })).toString('base64url')
    return `${payload}.${this._sign(payload)}`
  }

  verifyToken(token) {
    if (typeof token !== 'string' || !token) return false
    const index = token.lastIndexOf('.')
    if (index <= 0) return false
    const payload = token.slice(0, index)
    const signature = token.slice(index + 1)
    const expected = this._sign(payload)
    const a = Buffer.from(signature)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      return typeof data.exp === 'number' && data.exp > Date.now()
    } catch {
      return false
    }
  }

  tokenFromRequest(request) {
    const cookies = parseCookies(request?.headers?.cookie)
    return cookies[this.cookieName] || ''
  }

  isAuthenticated(request) {
    return !this.enabled || this.verifyToken(this.tokenFromRequest(request))
  }

  cookieHeader(token, { secure = false } = {}) {
    const maxAge = Math.floor(this.ttlMs / 1000)
    return `${this.cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
  }

  clearCookieHeader({ secure = false } = {}) {
    return `${this.cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`
  }

  _attempt(ip, now) {
    const current = this._attempts.get(ip)
    if (!current || current.resetAt <= now) return null
    return current
  }

  checkLoginAllowed(ip, now = Date.now()) {
    const attempt = this._attempt(ip, now)
    if (!attempt || attempt.count < this.maxAttempts) return { allowed: true, retryAfter: 0 }
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((attempt.resetAt - now) / 1000)) }
  }

  recordLoginFailure(ip, now = Date.now()) {
    const attempt = this._attempt(ip, now)
    if (attempt) attempt.count += 1
    else this._attempts.set(ip, { count: 1, resetAt: now + this.windowMs })
    if (this._attempts.size > 5000) {
      for (const [key, value] of this._attempts) if (value.resetAt <= now) this._attempts.delete(key)
    }
  }

  resetLoginFailures(ip) {
    this._attempts.delete(ip)
  }
}
