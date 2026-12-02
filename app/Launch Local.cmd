@echo off
setlocal EnableExtensions
title TCF Connect - Local
cd /d "%~dp0"

set "ELECTRON_RUN_AS_NODE="
set "TCF_CONNECT_API_URL=http://127.0.0.1:9060/api/v1"
set "TCF_CONNECT_LOCAL_PROFILE=1"

where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install Node.js and try again.
  goto :failed
)

if not exist "node_modules\.bin\electron-vite.cmd" (
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :failed
)

rem Network Monitor can read Production without the local API or DEV gateway.
rem Start the development server separately when working with local business data.
echo Starting TCF Connect Local with live code updates...
call npm run dev
if errorlevel 1 goto :failed
exit /b 0

:failed
echo.
echo TCF Connect Local could not start. See the message above.
pause
exit /b 1
