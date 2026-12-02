@echo off
rem Legacy development launcher. Keep it pointed at the live Local entrypoint.
call "%~dp0Launch Local.cmd"
exit /b %errorlevel%
