@echo off
setlocal
title Nexus - Instalador
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1"
if errorlevel 1 (
  echo.
  echo [Nexus] A instalacao falhou. Veja o erro acima.
  pause
  exit /b 1
)
echo.
pause
