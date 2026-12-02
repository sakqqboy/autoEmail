@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "Start Data Service.ps1" -Source
if errorlevel 1 pause
