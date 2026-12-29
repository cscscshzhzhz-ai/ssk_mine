import path from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

dotenv.config({ quiet: true })

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

function toInt(value, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function toBool(value) {
  return ['1', 'true', 'yes', 'on', 'да'].includes(String(value ?? '').toLowerCase())
}

function toList(value) {
  return String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean)
}

export function loadConfig(env = process.env) {
  return {
    appVersion: pkg.version,
    projectRoot,
    publicDir: path.join(projectRoot, 'public'),

    host: String(env.HOST || '127.0.0.1').trim(),
    port: toInt(env.PORT, 3000, { min: 1, max: 65535 }),
    trustProxy: toBool(env.TRUST_PROXY),
    logLevel: String(env.LOG_LEVEL || 'info').trim(),

    panelPassword: env.PANEL_PASSWORD ?? '',
    sessionSecret: env.SESSION_SECRET ?? '',
    sessionTtlMs: toInt(env.SESSION_TTL_DAYS, 7, { min: 1, max: 90 }) * 24 * 60 * 60 * 1000,
    cookieName: 'botfabrik_session',

    maxBots: toInt(env.MAX_BOTS, 8, { min: 1, max: 64 }),
    mcHost: String(env.MC_HOST || 'localhost').trim(),
    mcPort: toInt(env.MC_PORT, 25565, { min: 1, max: 65535 }),
    mcVersion: String(env.MC_VERSION || '1.21.11').trim(),
    mcChatLength: 256,
    profilesDir: path.resolve(projectRoot, env.MS_PROFILES_DIR || '.minecraft-profiles'),

    pluginsDir: path.resolve(projectRoot, env.PLUGINS_DIR || 'plugins'),
    disabledPlugins: toList(env.DISABLED_PLUGINS),
    feedLimit: 500
  }
}
