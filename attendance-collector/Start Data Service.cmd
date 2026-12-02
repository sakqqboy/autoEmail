@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start Data Service.ps1" -View
if errorlevel 1 pause
