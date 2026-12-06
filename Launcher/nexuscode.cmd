@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NEXUS_CLI="
if exist "%~dp0..\CLI\dist\cli.js" set "NEXUS_CLI=%~dp0..\CLI\dist\cli.js"
if not defined NEXUS_CLI if exist "%~dp0..\cli\dist\cli.js" set "NEXUS_CLI=%~dp0..\cli\dist\cli.js"
if not defined NEXUS_CLI (
  echo [NexusCode] CLI nao compilada. Execute npm run build na pasta CLI.
  exit /b 1
)
REM Search PATH explicitly: never execute a node.exe planted in the current project.
set "NEXUS_NODE="
if exist "%~dp0..\runtime\node.exe" set "NEXUS_NODE=%~dp0..\runtime\node.exe"
if not defined NEXUS_NODE for /f "delims=" %%N in ('""%SystemRoot%\System32\where.exe" "$PATH:node.exe""') do if not defined NEXUS_NODE set "NEXUS_NODE=%%N"
if not defined NEXUS_NODE (
  echo [NexusCode] Instale Node.js 20.11 ou superior para executar a CLI.
  exit /b 1
)
title NexusCode
if /i "%~1"=="--nexus-version" (
  echo NexusCode CLI
  "%NEXUS_NODE%" "%NEXUS_CLI%" --version
  exit /b
)
"%NEXUS_NODE%" "%NEXUS_CLI%" %*
exit /b %ERRORLEVEL%
