@echo off
setlocal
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

if /i "%~1"=="cli" (
  shift
  "%APP_DIR%\resources\opencode-cli.exe" %*
  exit /b %ERRORLEVEL%
)

if /i "%~1"=="desktop" (
  start "" "%APP_DIR%\Nexus.exe"
  exit /b 0
)

echo.
echo   ==============================
echo               NEXUS
echo   ==============================
echo.
echo   1 - Abrir Nexus Desktop
echo   2 - Abrir Nexus CLI (terminal)
echo   3 - Sair
echo.
set /p "OP=Escolha [1-3]: "
if "%OP%"=="1" (
  start "" "%APP_DIR%\Nexus.exe"
  exit /b 0
)
if "%OP%"=="2" (
  "%APP_DIR%\resources\opencode-cli.exe"
  exit /b %ERRORLEVEL%
)
exit /b 0
