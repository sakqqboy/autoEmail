@echo off
rem Local development API, also used by the existing Windows Startup shortcut.
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0Start development server.ps1"
exit /b %errorlevel%
