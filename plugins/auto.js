import { CommandError } from '../src/errors.js'

const running = new Set()
const MAX_STEPS = 50
const STEP_DELAY_MS = 500

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Splits a script on commas outside quotes, so /chat "a, b" stays one step. */
export function splitScript(script) {
  const steps = []
  let current = ''
  let quote = null
  for (const char of String(script ?? '')) {
    if (quote) {
      current += char
      if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
      current += char
    } else if (char === ',') {
      if (current.trim()) steps.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  if (current.trim()) steps.push(current.trim())
  return steps
}

export default {
  id: 'auto',
  name: 'Автоскрипты',
  version: '1.0.0',
  order: 15,
  author: 'BotFabrik',
  description: 'Последовательное выполнение команд панели одной строкой: /auto /come Sells, /come Sells2.',
  commands: {
    auto: {
      description: 'Выполнить команды по очереди; шаги разделяются запятыми, wait N — пауза в секундах',
      aliases: ['script'],
      rest: true,
      params: [
        { name: 'script', type: 'string', label: 'Скрипт', placeholder: '/come Sells, /come Sells2' }
      ],
      async run({ bot, botId, args, services }) {
        const key = botId || bot
        if (running.has(key)) throw new CommandError('Автоскрипт уже выполняется для этого бота')
        const steps = splitScript(args.script)
        if (!steps.length) throw new CommandError('Укажите команды через запятую. Например: /auto /come Sells, /come Sells2')
        if (steps.length > MAX_STEPS) throw new CommandError(`В скрипте больше ${MAX_STEPS} шагов — разделите его на части`)

        running.add(key)
        let completed = 0
        try {
          for (let index = 0; index < steps.length; index += 1) {
            const step = steps[index]
            const pause = step.match(/^wait\s+(\d+(?:[.,]\d+)?)$/i)
            if (pause) {
              const seconds = Math.min(Number(pause[1].replace(',', '.')), 600)
              await sleep(seconds * 1000)
              completed += 1
              continue
            }
            const result = await services.commands.executeInput({ target: key, input: step, source: 'auto' })
            if (!result?.ok) {
              const failed = result?.results?.find((item) => !item.ok)
              throw new CommandError(`Шаг ${index + 1} «${step}» не выполнен: ${failed?.message || 'ошибка'}`)
            }
            completed += 1
            if (index < steps.length - 1) await sleep(STEP_DELAY_MS)
          }
        } finally {
          running.delete(key)
        }
        return `Автоскрипт выполнен: ${completed} из ${steps.length} шагов`
      }
    }
  }
}
