@echo off
chcp 65001 >nul
setlocal EnableExtensions
title BotFabrik

cd /d "%~dp0"

set "NO_BROWSER="
if /i "%~1"=="--no-browser" set "NO_BROWSER=1"

echo.
echo  BotFabrik - пульт управления Minecraft-ботами
echo  ------------------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [Ошибка] Node.js не найден. Установите Node.js 22 или новее:
  echo          https://nodejs.org/
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%V in ('node --version 2^>nul') do set "NODE_VERSION=%%V"
echo [1/3] Node.js %NODE_VERSION%

if not exist "node_modules\mineflayer\package.json" (
  echo [2/3] Устанавливаю зависимости, это может занять пару минут...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo.
    echo [Ошибка] Не удалось установить зависимости.
    pause
    exit /b 1
  )
) else (
  echo [2/3] Зависимости уже установлены.
)

set "PORT=3000"
if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if /i "%%A"=="PORT" set "PORT=%%B"
  )
)
set "PORT=%PORT: =%"
if "%PORT%"=="" set "PORT=3000"

netstat -ano -p tcp 2>nul | findstr /R /C:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo.
  echo Панель уже запущена на порту %PORT%.
  if not defined NO_BROWSER start "" "http://127.0.0.1:%PORT%"
  if not defined NO_BROWSER echo Открываю http://127.0.0.1:%PORT%
  exit /b 0
)

if not exist ".env" (
  echo [i] Файл .env не найден: панель запустится без пароля только на localhost.
  echo     Для постоянной работы скопируйте .env.example в .env и задайте пароль.
)

echo [3/3] Запускаю панель: http://127.0.0.1:%PORT%
echo      Остановить сервер: Ctrl+C или закрыть это окно.
echo.
if not defined NO_BROWSER start "" "http://127.0.0.1:%PORT%"

node src\server.js
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [BotFabrik] Сервер завершился с кодом %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
