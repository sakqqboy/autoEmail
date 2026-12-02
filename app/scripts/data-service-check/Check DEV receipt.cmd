@echo off
setlocal
if "%~1"=="" goto :usage
cd /d "%~dp0..\..\..\tcf-asset\api"
node --env-file=.env.local "%~dp0check-dev.cjs" "%~f1"
goto :done
:usage
echo Drag the DEV-proof JSON file from the office PC onto this command file.
:done
pause
