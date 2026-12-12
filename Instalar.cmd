@echo off
setlocal
title Nexus - Instalador
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1"
if errorlevel 1 (
  echo.
  echo [Nexus] A instalacao falhou. Veja o erro acima.
  pause
  exit /b 1
)
echo.
pause
