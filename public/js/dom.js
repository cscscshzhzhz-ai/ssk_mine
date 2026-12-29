const SVG_NS = 'http://www.w3.org/2000/svg'

/** Tiny hyperscript helper. All dynamic text goes through textContent, never innerHTML. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') element.className = value
    else if (key === 'text') element.textContent = value
    else if (key === 'dataset') Object.assign(element.dataset, value)
    else if (key === 'attrs') {
      for (const [name, attrValue] of Object.entries(value)) {
        if (attrValue === false || attrValue === null || attrValue === undefined) continue
        element.setAttribute(name, attrValue === true ? '' : String(attrValue))
      }
    } else if (key === 'on') {
      for (const [eventName, handler] of Object.entries(value)) element.addEventListener(eventName, handler)
    } else if (key === 'list') {
      element.setAttribute('list', value)
    } else if (key in element) {
      element[key] = value
    } else if (value === true) {
      element.setAttribute(key, '')
    } else {
      element.setAttribute(key, String(value))
    }
  }
  appendChildren(element, children)
  return element
}

export function appendChildren(element, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) appendChildren(element, child)
    else if (child instanceof Node) element.appendChild(child)
    else element.appendChild(document.createTextNode(String(child)))
  }
}

export function clear(element) {
  while (element.firstChild) element.removeChild(element.firstChild)
}

export function replace(element, ...children) {
  clear(element)
  appendChildren(element, children)
}

export function icon(name, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', className)
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const use = document.createElementNS(SVG_NS, 'use')
  use.setAttribute('href', `#i-${name}`)
  svg.appendChild(use)
  return svg
}

export function formatClock(timestamp, { seconds = true } = {}) {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '—'
  const parts = [date.getHours(), date.getMinutes()]
  if (seconds) parts.push(date.getSeconds())
  return parts.map((part) => String(part).padStart(2, '0')).join(':')
}

export function formatNumber(value, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const factor = 10 ** digits
  return String(Math.round(value * factor) / factor)
}

export function formatDuration(totalSeconds) {
  if (typeof totalSeconds !== 'number' || !Number.isFinite(totalSeconds) || totalSeconds < 0) return '—'
  const seconds = Math.floor(totalSeconds)
  if (seconds < 60) return `${seconds} с`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return `${minutes} м ${String(rest).padStart(2, '0')} с`
  const hours = Math.floor(minutes / 60)
  return `${hours} ч ${String(minutes % 60).padStart(2, '0')} м`
}

export function plural(count, [one, few, many]) {
  const mod10 = Math.abs(count) % 10
  const mod100 = Math.abs(count) % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

export function initials(name) {
  const words = String(name || '?').trim().split(/[\s_-]+/).filter(Boolean)
  const letters = words.length > 1 ? [words[0][0], words[1][0]] : Array.from(words[0] || '?')
  return letters.join('').toUpperCase()
}

export function statusFor(bot) {
  if (bot.status === 'online') return { tone: 'online', label: 'В игре' }
  if (bot.status === 'connecting') return { tone: 'connecting', label: bot.authPrompt ? 'Ожидает вход' : 'Подключается' }
  if (bot.error) return { tone: 'error', label: 'Ошибка' }
  return { tone: 'offline', label: 'Не в сети' }
}

export function dimensionLabel(dimension) {
  const key = String(dimension || '').replace(/^minecraft:/, '').replace(/^the_/, '')
  if (!key) return '—'
  if (key === 'overworld') return 'Верхний мир'
  if (key === 'nether') return 'Незер'
  if (key === 'end') return 'Край'
  return key || '—'
}

export function safeHttpUrl(value) {
  try {
    const url = new URL(String(value))
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
