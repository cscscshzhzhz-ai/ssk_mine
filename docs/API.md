# REST API и WebSocket

Базовая часть URL в локальном запуске: `http://127.0.0.1:3000`. Все ответы API — JSON в UTF-8. Ошибки имеют единый формат:

```json
{ "error": { "code": "bot_offline", "message": "Бот «Шахтёр-1» не в сети" } }
```

Поле `details` появляется только у некоторых ошибок (например, список поддерживаемых версий при `unsupported_version`).

## Авторизация

Если задан `PANEL_PASSWORD`, все маршруты `/api/*` (кроме `/api/health`, `/api/auth/status`, `/api/auth/login`, `/api/auth/logout`) и WebSocket требуют cookie `botfabrik_session`. Cookie ставится после входа, имеет атрибуты `HttpOnly; SameSite=Strict; Path=/` и живёт `SESSION_TTL_DAYS` дней. Если `PANEL_PASSWORD` пуст, проверка выключена.

| Метод | Путь | Доступ | Описание |
| --- | --- | --- | --- |
| GET | `/api/health` | публичный | `{ ok, name, version, uptimeSeconds }`. |
| GET | `/api/auth/status` | публичный | `{ authRequired, authenticated }`. |
| POST | `/api/auth/login` | публичный | Тело `{ password }`. Ставит cookie. |
| POST | `/api/auth/logout` | публичный | Очищает cookie. |

После пяти неудачных попыток входа с одного IP за 10 минут логин возвращает `429` и заголовок `Retry-After` (в секундах). Успешный вход сбрасывает счётчик. За обратным прокси включите `TRUST_PROXY=1`, иначе все запросы будут выглядеть как один IP.

```bash
# вход и сохранение cookie
curl -s -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"password":"change-me-to-a-long-password"}' \
  http://127.0.0.1:3000/api/auth/login

# защищённый запрос
curl -s -b cookies.txt http://127.0.0.1:3000/api/state
```

## Состояние и боты

| Метод | Путь | Тело | Ответ |
| --- | --- | --- | --- |
| GET | `/api/state` | — | `{ bots, feed, plugins, pluginErrors, config, serverTime }`. Используется для начальной загрузки интерфейса. |
| GET | `/api/plugins` | — | `{ plugins, errors }`. |
| POST | `/api/bots` | `{ name?, username, host, port, version, auth }` | `201 { ok: true, bot }`. Сразу запускает подключение. |
| POST | `/api/bots/:id/connect` | — | `{ ok: true, bot }`. Запускает подключение, если бот ещё не подключён. |
| POST | `/api/bots/:id/disconnect` | — | `{ ok: true, bot }`. Отключает бота, запись остаётся в панели. |
| DELETE | `/api/bots/:id` | — | `{ ok: true }`. Отключает и удаляет запись. |

Поля создания бота:

| Поле | Описание |
| --- | --- |
| `name` | Название в панели, 1–32 символа. Если пусто — берётся `username` (для Microsoft — часть до `@`). Имена в панели уникальны без учёта регистра. |
| `username` | Для `offline` — ник 3–16 символов `[A-Za-z0-9_]`. Для `microsoft` — ключ профиля (обычно email), 1–254 символа без пробелов. |
| `host` | IP или домен без схемы. По умолчанию `MC_HOST`. |
| `port` | Целое 1–65535. По умолчанию `MC_PORT`. |
| `version` | Версия из списка `config.versions` (протестированные Mineflayer версии). По умолчанию `MC_VERSION` = `1.21.11`. |
| `auth` | `offline` или `microsoft`. По умолчанию `offline`. |

Объект бота:

```json
{
  "id": "8a0f0d0e-3d8a-4dbb-9e55-7e4a2d1d1c11",
  "name": "Шахтёр-1",
  "host": "mc.example.net",
  "port": 25565,
  "username": "Miner_01",
  "auth": "offline",
  "version": "1.21.11",
  "status": "online",
  "error": null,
  "authPrompt": null,
  "createdAt": 1798450000000,
  "connectedAt": 1798450100000,
  "mcUsername": "Miner_01",
  "stats": {
    "health": 17.5,
    "food": 14,
    "level": 22,
    "xp": 0.42,
    "position": { "x": 128.4, "y": 63, "z": -942.2 },
    "dimension": "overworld",
    "players": 3,
    "ping": 42,
    "sessionSeconds": 4520
  }
}
```

`status` — одно из `connecting`, `online`, `offline`. Если `status` равен `connecting` и для Microsoft-аккаунта нужен вход, в `authPrompt` появляется `{ userCode, verificationUri }`. `stats` равен `null`, пока бот не в игре. `error` содержит причину последней ошибки отключения и очищается после успешного спавна. `mcUsername` — фактический ник в игре (важно для Microsoft), может быть `null`.

Лимит ботов задаётся `MAX_BOTS` (по умолчанию 8). При превышении вернётся `409 bot_limit`.

## Чат, команды и действия

| Метод | Путь | Тело | Описание |
| --- | --- | --- | --- |
| POST | `/api/chat` | `{ target, message }` | Отправить сообщение в публичный чат. Без разбора слэшей. |
| POST | `/api/command` | `{ target, input }` | Верхняя строка: чат, `/команда` плагина, `//серверная команда` или `/chat <сообщение или /команда>`. |
| POST | `/api/actions/:pluginId/:command` | `{ target, params }` | Выполнить действие плагина с JSON-параметрами. |

`target` — `"all"` (все боты в сети) или `id` конкретного бота. Если бот не в сети — `409 bot_offline`; если в сети никого нет — `409 no_online_bots`; если ID не найден — `404 bot_not_found`.

`POST /api/command` возвращает:

```json
{
  "ok": true,
  "kind": "command",
  "pluginId": "movement",
  "command": "goto",
  "results": [
    { "botId": "8a0f…", "botName": "Шахтёр-1", "ok": true, "message": "Прибыл в точку 100 64 -900", "durationMs": 8412 }
  ]
}
```

`kind` — `chat`, `server` или `command`. `ok` равен `true`, только если все результаты успешны. Если команда выполнена частью ботов, HTTP-статус всё равно `200`, а отдельные результаты имеют `ok: false`. Ошибки валидации (неизвестная команда, не хватает параметра, неверный тип) возвращают `400 command_error`; неизвестное действие — `404 action_not_found`.

Для действий из панели параметры передаются объектом; значения могут быть строками, числами или boolean, сервер приведёт их к типу:

```bash
curl -s -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"target":"all","params":{"x":100,"y":64,"z":-900,"range":2}}' \
  http://127.0.0.1:3000/api/actions/movement/goto
```

## Маршруты плагинов

Каждый плагин может зарегистрировать собственные маршруты под `/api/plugins/<pluginId>/...`. Они подчиняются той же авторизации. Пример встроенного виджета:

```bash
curl -s -b cookies.txt "http://127.0.0.1:3000/api/plugins/inventory/widget?botId=<id>"
# { "items": [ { "label": "Занято", "value": "7 сл." }, { "label": "Предметов", "value": "143" } ] }
```

Без `botId` или для незнакомого ID виджет возвращает значение-заглушку `—`. Полный контракт описан в [docs/PLUGINS.md](PLUGINS.md#доступ-к-сайту).

## WebSocket (Socket.IO)

Клиент подключается к тому же origin с cookie. При включённом пароле без валидной cookie соединение отклоняется с `connect_error` и сообщением `unauthorized`.

Сервер отправляет:

| Событие | Данные | Когда |
| --- | --- | --- |
| `server:hello` | `{ ts }` | Сразу после подключения. |
| `bot:update` | Объект бота | Создание, смена статуса, подключение, ошибка, отключение. |
| `bot:remove` | `id` | Удаление записи. |
| `feed:item` | Элемент ленты | Новое сообщение чата, событие или результат команды. |
| `stats:tick` | `{ [botId]: { stats, mcUsername } }` | Раз в секунду, пока есть боты в сети. |

Клиентских событий, изменяющих состояние, нет: все действия идут через REST. Лимит ленты — 500 последних записей; `feed:item` содержит `id`, `ts`, `kind`, `text`, `botId`, `botName`, `author` и (для действий) `ok`.

## Коды ошибок

| HTTP | `code` | Когда |
| --- | --- | --- |
| 400 | `validation_error`, `invalid_body`, `invalid_json`, `command_error` | Неверные поля запроса, JSON или параметры команды. |
| 400 | `unsupported_version` | Версия Minecraft не входит в список поддерживаемых. `details.supported` содержит доступные. |
| 401 | `unauthorized`, `invalid_password` | Нет/просрочена сессия или неверный пароль. |
| 404 | `not_found`, `bot_not_found`, `action_not_found` | Маршрут, бот или действие не найдены. |
| 409 | `bot_limit`, `duplicate_name`, `bot_busy`, `bot_offline`, `no_online_bots` | Конфликт состояния флота. |
| 413 | `payload_too_large` | Тело запроса больше 64 КБ. |
| 429 | `too_many_attempts` | Превышен лимит попыток входа. |
| 500 | `internal_error` | Непредвиденная ошибка; подробности — в логе сервера. |

---

См. также: [разработка плагинов](PLUGINS.md) · [README](../README.md)
