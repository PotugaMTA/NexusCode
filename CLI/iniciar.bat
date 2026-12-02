@echo off
setlocal

where node.exe >nul 2>&1
if errorlevel 1 (
    echo Node.js nao foi encontrado. Instale em https://nodejs.org e tente novamente.
    pause
    exit /b 1
)

pushd "%~dp0"
if errorlevel 1 (
    echo Nao foi possivel abrir a pasta do NexusCode.
    pause
    exit /b 1
)

node.exe "bin\nexuscode.js" --provider ollama --model qwen3:4b-instruct %*
set "nexus_exit=%errorlevel%"
popd

if not "%nexus_exit%"=="0" (
    echo.
    echo A CLI encerrou com erro. Confira a mensagem acima e se o Ollama esta aberto.
    pause
)

exit /b %nexus_exit%
