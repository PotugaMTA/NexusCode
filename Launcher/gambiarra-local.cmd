@echo off
setlocal EnableExtensions DisableDelayedExpansion
REM Local NexusCode wrapper for the unmodified upstream engine.
set "NEXUS_ENGINE="
if exist "%~dp0..\engine\opencode-cli.exe" set "NEXUS_ENGINE=%~dp0..\engine\opencode-cli.exe"
if not defined NEXUS_ENGINE if exist "%~dp0..\Desktop\resources\opencode-cli.exe" set "NEXUS_ENGINE=%~dp0..\Desktop\resources\opencode-cli.exe"
if not defined NEXUS_ENGINE (
  echo [NexusCode] Motor nao encontrado. Execute install-nexuscode-cli.ps1 a partir do repositorio.
  exit /b 1
)
if not defined NEXUSCODE_XDG_ROOT set "NEXUSCODE_XDG_ROOT=%APPDATA%\NexusCode\xdg"
set "XDG_DATA_HOME=%NEXUSCODE_XDG_ROOT%\data"
set "XDG_CONFIG_HOME=%NEXUSCODE_XDG_ROOT%\config"
set "XDG_CACHE_HOME=%NEXUSCODE_XDG_ROOT%\cache"
set "XDG_STATE_HOME=%NEXUSCODE_XDG_ROOT%\state"
set "XDG_RUNTIME_DIR=%NEXUSCODE_XDG_ROOT%\runtime"
REM These names are supported by the engine; its internal folder stays opencode.
set "OPENCODE_CONFIG_DIR=%XDG_CONFIG_HOME%\opencode"
set "OPENCODE_CONFIG="
set "OPENCODE_CONFIG_CONTENT="
set "OPENCODE_CONFIG_CONTENT_FILE="
set "OPENCODE_CLI_CONFIG_CONTENT="
set "OPENCODE_TEST_HOME="
set "OPENCODE_DB="
set "LARPCODE_OPENCODE_DATA="
set "LARPCODE_OPENCODE_DB="
set "LARPCODE_DESKTOP_XDG_ROOT=%NEXUSCODE_XDG_ROOT%"
set "OPENCODE_DISABLE_AUTOUPDATE=1"
for %%D in ("%XDG_DATA_HOME%" "%OPENCODE_CONFIG_DIR%" "%XDG_CACHE_HOME%" "%XDG_STATE_HOME%" "%XDG_RUNTIME_DIR%") do (
  if not exist "%%~D" mkdir "%%~D" >nul 2>nul
  if not exist "%%~D" (
    echo [NexusCode] Nao foi possivel criar o diretorio de dados.
    exit /b 1
  )
)
REM Never evaluate auth.env or other files as shell commands. Use auth/settings.
title Gambiarra local
if "%~1"=="" (
  echo Gambiarra local - motor original
  echo.
)
if /i "%~1"=="--nexus-version" (
  echo NexusCode CLI launcher 1.2.0
  exit /b 0
)
"%NEXUS_ENGINE%" %*
exit /b %ERRORLEVEL%
