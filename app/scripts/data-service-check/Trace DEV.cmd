@echo off
setlocal
cd /d "%~dp0..\.."
set "ELECTRON_RUN_AS_NODE="
set "TCF_CONNECT_LOCAL_PROFILE=1"
set "TCF_CONNECT_API_URL=http://127.0.0.1:9060/api/v1"
set "TCF_DATA_SERVICE_TRACE=1"
set "TCF_DATA_SERVICE_TRACE_FILE=%TEMP%\TCF-page-check-%RANDOM%-%RANDOM%.log"
echo Quit the existing TCF Connect Local viewer from its tray menu before starting this check.
echo Keep the office Data Service running. Test results appear in this window.
echo Trace file: "%TCF_DATA_SERVICE_TRACE_FILE%"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "..\tcf-asset\Start development server.ps1"
if errorlevel 1 goto :done
call node_modules\.bin\electron-vite.cmd dev --config scripts/data-service-check/trace.config.mts
:done
pause
