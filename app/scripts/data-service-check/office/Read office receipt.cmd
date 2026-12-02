@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
set "TCF_TEST_SCAN_TIME="
set /p "TCF_TEST_SCAN_TIME=Time of your TCF scan today (Bangkok HH:mm:ss): "
if not exist "%LOCALAPPDATA%\Programs\TCF Connect Data Service\TCF Connect Data Service.exe" goto :missing
"%LOCALAPPDATA%\Programs\TCF Connect Data Service\TCF Connect Data Service.exe" "%~dp0read-office.cjs"
goto :done
:missing
echo Install TCF Connect Data Service DEV on the office computer first.
:done
pause
