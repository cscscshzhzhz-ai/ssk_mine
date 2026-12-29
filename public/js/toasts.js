import { h, icon } from './dom.js'

const container = document.getElementById('toasts')
const ICONS = { success: 'check', error: 'alert', warn: 'alert', info: 'terminal' }

function dismiss(node) {
  if (!node.isConnected) return
  node.classList.add('is-leaving')
  setTimeout(() => node.remove(), 190)
}

/** Shows a short-lived notification. Messages are plain text, never HTML. */
export function toast(message, type = 'info', timeout = 4500) {
  if (!container) return
  const node = h('div', { class: `toast toast--${type}`, attrs: { role: type === 'error' ? 'alert' : 'status' } },
    icon(ICONS[type] || ICONS.info, 'icon toast__icon'),
    h('span', { class: 'toast__text', text: String(message) }),
    h('button', { class: 'toast__close', type: 'button', attrs: { 'aria-label': 'Закрыть уведомление' }, on: { click: () => dismiss(node) } }, icon('x'))
  )
  container.appendChild(node)
  while (container.children.length > 4) container.firstElementChild.remove()
  if (timeout > 0) setTimeout(() => dismiss(node), timeout)
}

export function toastFromError(error, fallback = 'Не удалось выполнить запрос') {
  toast(error?.message || fallback, 'error', 6000)
}
