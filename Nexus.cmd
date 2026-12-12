@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Nexus

set "INSTALLED=%LOCALAPPDATA%\Programs\Nexus"
set "LOCAL_DIST=%~dp0dist\desktop\app"
set "APP_DIR="

if exist "%INSTALLED%\Nexus.exe" set "APP_DIR=%INSTALLED%"
if not defined APP_DIR if exist "%LOCAL_DIST%\Nexus.exe" set "APP_DIR=%LOCAL_DIST%"

if not defined APP_DIR (
  echo [Nexus] Ainda nao instalado. Execute Instalar.cmd primeiro.
  pause
  exit /b 1
)

if /i "%~1"=="cli" goto cli
if /i "%~1"=="desktop" goto desktop
echo 1 - Nexus Desktop
echo 2 - Nexus CLI
echo 3 - Sair
"%SystemRoot%\System32\choice.exe" /c 123 /n /m "Escolha [1-3]: "
if errorlevel 3 exit /b 0
if errorlevel 2 goto interactive
if not errorlevel 1 exit /b 1
:desktop
start "" "%APP_DIR%\Nexus.exe"
exit /b %ERRORLEVEL%
:cli
if "%~2"=="" goto interactive
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\cli.ps1" %*
exit /b %ERRORLEVEL%
:interactive
"%APP_DIR%\resources\opencode-cli.exe"
exit /b %ERRORLEVEL%
