const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 }

/**
 * Small dependency-free logger. Every line carries a UTC timestamp and scope,
 * which makes the output of several bots readable in one terminal.
 */
export function createLogger({ level = process.env.LOG_LEVEL || 'info', scope = 'botfabrik', sink = console } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info

  const write = (levelName, message, meta) => {
    if (LEVELS[levelName] < threshold) return
    const line = `${new Date().toISOString()} ${levelName.toUpperCase().padEnd(5)} [${scope}] ${message}`
    if (meta === undefined) sink[levelName](line)
    else sink[levelName](line, meta)
  }

  return {
    level,
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
    child: (childScope) => createLogger({ level, scope: `${scope}:${childScope}`, sink })
  }
}
