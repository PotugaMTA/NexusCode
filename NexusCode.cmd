@echo off
setlocal EnableExtensions DisableDelayedExpansion
if /i "%~1"=="desktop" goto desktop
if /i "%~1"=="cli" goto cli
echo NexusCode
echo.
echo   1. Desktop
echo   2. CLI NexusCode
echo.
"%SystemRoot%\System32\choice.exe" /c 12 /n /m "Abrir [1/2]: "
if errorlevel 255 exit /b 1
if errorlevel 2 goto cli
:desktop
call "%~dp0Desktop\NexusCode.cmd"
exit /b %ERRORLEVEL%
:cli
call "%~dp0Launcher\nexuscode.cmd"
exit /b %ERRORLEVEL%
