@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo Falha na instalacao. Veja a mensagem acima.
  pause
  exit /b 1
)
echo.
echo Instalado. Feche os terminais antigos e abra um novo CMD.
echo Digite nexuscode para abrir a CLI ou use o atalho NexusCode Desktop.
pause
