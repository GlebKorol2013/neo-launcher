@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Neo Launcher - Build EXE

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install the current LTS version from https://nodejs.org
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm not found. Reinstall Node.js including npm.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [Neo] Installing project dependencies...
  call npm install
  if errorlevel 1 goto install_error
)

echo [Neo] Checking TypeScript...
call npm run check
if errorlevel 1 goto build_error

echo [Neo] Building the interface...
call npm run build
if errorlevel 1 goto build_error

echo [Neo] Creating Windows installer...
call node scripts/cf-key.cjs
if errorlevel 1 goto build_error
call npx electron-builder --win nsis
if errorlevel 1 goto package_error

echo [Neo] Creating portable ZIP...
call node scripts/pack-portable.cjs
if errorlevel 1 goto package_error

echo.
echo [SUCCESS] Build complete. Look in the release folder.
pause
exit /b 0

:install_error
echo [ERROR] npm install failed. Check internet access and npm output.
pause
exit /b 1
:build_error
echo [ERROR] Interface/typecheck build failed. See errors above.
pause
exit /b 1
:package_error
echo [ERROR] electron-builder failed. See errors above.
pause
exit /b 1
