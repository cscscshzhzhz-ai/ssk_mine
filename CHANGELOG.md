# История изменений

Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версии — по [Semantic Versioning](https://semver.org/lang/ru/).

## [1.0.0] — 2026-12-29

### Добавлено

- Веб-панель BotFabrik: флот ботов, верхняя строка команд, лента чата и событий, колонка действий плагинов.
- Поддержка Minecraft 1.21.11 через Mineflayer 4.39: несколько ботов, offline- и Microsoft-вход, коды устройства Microsoft.
- Встроенные плагины: `core`, `movement`, `inventory`, `mining`, `combat` (24 команды).
- Plugin SDK: команды с типизированными параметрами, `setup`/`teardown`, `onCleanup`, Express-маршруты под `/api/plugins/<id>`, виджеты, зависимости и порядок загрузки, изоляция ошибок.
- REST API, Socket.IO-события и опциональная авторизация по паролю с HMAC-сессиями и rate limit.
- Тёмный адаптивный интерфейс без сборщика; собственные шрифты Onest, Unbounded и JetBrains Mono.
- Документация: README, `docs/PLUGINS.md`, `docs/API.md`, пример плагина.
- Инфраструктура: ESLint, 13 тестов на `node:test`, CI для Node 22/24, Dockerfile, docker-compose, Dependabot.
- Windows-запускатор `start.bat`: проверка Node.js, установка зависимостей, запуск панели и открытие браузера.

### Известные ограничения

- Состояние флота хранится в памяти и теряется при перезапуске панели.
- Нет очереди команд на бота и автоматического переподключения.
- Нет ролей и прав пользователей.
