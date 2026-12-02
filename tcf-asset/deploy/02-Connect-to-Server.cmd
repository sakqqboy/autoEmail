@echo off
setlocal EnableExtensions
title TCF Connect - Central Server Setup

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Set-TCFConnectServer.ps1" -ApiUrl "https://kpconnext.com/api/v1"
if errorlevel 1 goto :failed

echo.
echo Central server setup completed.
echo Close and reopen TCF Connect using its Desktop shortcut.
if /I not "%~1"=="/silent" pause
exit /b 0

:failed
echo.
echo Server setup failed. Read the message above.
echo If access was denied, ask IT to run this file as administrator.
if /I not "%~1"=="/silent" pause
exit /b 1
