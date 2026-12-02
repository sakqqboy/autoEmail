@echo off
setlocal EnableExtensions
title TCF Connect - Local
cd /d "%~dp0"

set "ELECTRON_RUN_AS_NODE="
set "TCF_CONNECT_API_URL=https://kpconnext.com/api/v1"
set "TCF_CONNECT_LOCAL_PROFILE=1"

where npm.cmd >nul 2>&1
if errorlevel 1 goto :built

where node.exe >nul 2>&1
if errorlevel 1 goto :built

if not exist "node_modules\.bin\electron-vite.cmd" (
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :failed
)

echo Starting TCF Connect Local with live code updates and central data...
call npm run dev
if errorlevel 1 goto :failed
exit /b 0

:built
if not exist "node_modules\electron\dist\electron.exe" goto :missing
if not exist "out\main\index.js" goto :missing
if not exist "out\renderer\index.html" goto :missing
echo Starting the latest local build of TCF Connect...
start "" /wait "node_modules\electron\dist\electron.exe" "."
if errorlevel 1 goto :failed
exit /b 0

:missing
echo The local build is missing. Install Node.js with npm to start from source.

:failed
echo.
echo TCF Connect Local could not start. See the message above.
pause
exit /b 1
