@echo off
setlocal EnableExtensions
title TCF Connect - Production

set "TARGET=%LOCALAPPDATA%\Programs\TCF Connect"
set "ELECTRON_RUN_AS_NODE="
set "TCF_CONNECT_API_URL=https://kpconnext.com/api/v1"
set "TCF_CONNECT_LOCAL_PROFILE="

if not exist "%TARGET%\TCF Connect.exe" (
  echo TCF Connect Production is not installed at:
  echo %TARGET%
  pause
  exit /b 1
)

start "" /D "%TARGET%" "%TARGET%\TCF Connect.exe"
exit /b %errorlevel%
