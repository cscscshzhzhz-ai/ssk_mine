/**
 * Пример внешнего плагина. Скопируйте файл в plugins/server-info.js и
 * перезапустите панель: команда появится в верхней строке и в колонке
 * «Действия», а виджет — в карточке плагина.
 */
export default {
  id: 'server-info',
  name: 'Инфо о сервере',
  version: '1.0.0',
  order: 200,
  author: 'BotFabrik example',
  description: 'Показывает бренд сервера и количество игроков онлайн. Демонстрирует команды, setup и web-маршрут.',

  commands: {
    server_info: {
      description: 'Бренд сервера, версия и число игроков в табе',
      params: [],
      run({ bot }) {
        const brand = bot.game?.serverBrand || 'неизвестно'
        const players = Object.keys(bot.players || {}).length
        return `Сервер: ${brand}; версия: ${bot.version}; игроков в табе: ${players}`
      }
    },
    echo: {
      description: 'Отправить сообщение в чат от имени бота',
      params: [
        { name: 'text', type: 'string', label: 'Текст', placeholder: 'Привет!' }
      ],
      run({ bot, args }) {
        bot.chat(args.text)
        return 'Сообщение отправлено в чат'
      }
    }
  },

  setup({ bot, logger, onCleanup }) {
    const onRain = () => logger.info(`Погода изменилась: дождь=${bot.isRaining}`)
    bot.on('rain', onRain)
    onCleanup(() => bot.removeListener('rain', onRain))
  },

  web: {
    widget: {
      label: 'Сервер',
      endpoint: '/api/plugins/server-info/widget'
    },
    routes(router, services) {
      router.get('/widget', (req, res) => {
        const record = services.bots.get(String(req.query.botId || ''))
        const bot = record?.status === 'online' ? record.bot : null
        if (!bot) return res.json({ items: [{ label: 'Сервер', value: '—' }] })
        return res.json({
          items: [
            { label: 'Бренд', value: bot.game?.serverBrand || 'vanilla' },
            { label: 'Игроков', value: String(Object.keys(bot.players || {}).length) }
          ]
        })
      })

      // Любой другой маршрут тоже доступен, например:
      // GET /api/plugins/server-info/session/:botId
      router.get('/session/:botId', (req, res) => {
        const record = services.bots.require(req.params.botId)
        res.json({
          bot: record.name,
          status: record.status,
          connectedAt: record.connectedAt,
          fuel: record.bot?.food ?? null
        })
      })
    }
  }
}
