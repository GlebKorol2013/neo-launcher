@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Neo Launcher

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install Node.js 20+ from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [Neo] First run: installing dependencies, this takes a few minutes...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed. Check internet access and the npm output above.
    pause
    exit /b 1
  )
)

rem Always rebuild the interface so an updated project never starts with a stale dist\
call npm run app
if errorlevel 1 (
  echo [ERROR] Launcher did not start. Review the output above.
  pause
  exit /b 1
)
