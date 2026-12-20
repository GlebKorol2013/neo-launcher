#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js не найден. Установите Node.js 20+ (https://nodejs.org) и запустите снова."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[Neo] Первый запуск: устанавливаю зависимости..."
  npm install || exit 1
fi

echo "[Neo] Собираю интерфейс..."
npm run build || exit 1

exec npx electron .
