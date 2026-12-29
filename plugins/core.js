import { CommandError } from '../src/errors.js'
import { formatPosition, round } from '../src/botUtils.js'

export default {
  id: 'core',
  name: 'Ядро',
  version: '1.0.0',
  order: 10,
  author: 'BotFabrik',
  description: 'Базовые сведения о боте: справка, статистика, игроки рядом и возрождение.',
  commands: {
    help: {
      description: 'Показать все команды панели',
      hidden: true,
      params: [],
      run({ services }) {
        return services.commands.helpText()
      }
    },
    stats: {
      description: 'Здоровье, еда, уровень, позиция и измерение',
      params: [],
      run({ bot }) {
        if (!bot.entity) throw new CommandError('Бот ещё не появился в мире')
        const dimension = bot.game?.dimension || 'неизвестно'
        return `Здоровье ${round(bot.health, 1)}/20, еда ${round(bot.food, 1)}/20, уровень ${bot.experience?.level ?? 0}, позиция ${formatPosition(bot.entity.position)}, измерение ${dimension}`
      }
    },
    players: {
      description: 'Игроки в радиусе и расстояние до них',
      params: [
        { name: 'radius', type: 'number', label: 'Радиус', default: 32, min: 1, max: 512, placeholder: '32' }
      ],
      run({ bot, args }) {
        if (!bot.entity) throw new CommandError('Бот ещё не появился в мире')
        const origin = bot.entity.position
        const players = Object.values(bot.players || {})
          .filter((player) => player.username !== bot.username && player.entity?.position)
          .map((player) => ({ name: player.username, distance: player.entity.position.distanceTo(origin) }))
          .filter((player) => player.distance <= args.radius)
          .sort((a, b) => a.distance - b.distance)
        if (!players.length) return `В радиусе ${args.radius} блоков других игроков не видно`
        const shown = players.slice(0, 20).map((player) => `${player.name} (${Math.round(player.distance)} бл.)`)
        return `Игроки в радиусе ${args.radius}: ${shown.join(', ')}${players.length > 20 ? ` и ещё ${players.length - 20}` : ''}`
      }
    },
    respawn: {
      description: 'Возродиться, если бот мёртв',
      params: [],
      run({ bot }) {
        if (typeof bot.respawn !== 'function') throw new CommandError('Возрождение недоступно для этого бота')
        if ((bot.health ?? 0) > 0) return 'Бот жив — возрождение не требуется'
        bot.respawn()
        return 'Запрос на возрождение отправлен'
      }
    }
  }
}
