# Release Windows x64

`build-release.ps1` cria um ZIP com Desktop WPF self-contained, CLI, Node oficial verificado por SHA256, licenças e instalador por utilizador. Os binários só vão para os assets da release, não para o Git.

```powershell
npm ci --prefix CLI
./packaging/windows/build-release.ps1
./packaging/windows/test-release.ps1 -Archive ./artifacts/releases/1.2.0/NexusCode-1.2.0-Windows-x64.zip
```

Use `-OutputDirectory` com uma pasta nova para repetir o build. O teste extrai e instala numa pasta temporária, cria um atalho de teste e valida CLI sem Node no PATH, abertura do Desktop e rejeição de ficheiros danificados. Não modifica PATH/atalhos reais.

O utilizador extrai o ZIP e executa `Instalar.cmd`. O instalador coloca os ficheiros em `%LOCALAPPDATA%\NexusCode`, adiciona `bin` ao PATH do utilizador e cria atalhos no Desktop/menu Iniciar. É preciso fechar e reabrir CMD/Windows Terminal. Dados de utilizador não são apagados. Não requer administrador.

O manifesto deteta corrupção; não substitui assinatura digital. O pacote ainda não tem Authenticode. Antes de publicar, testar o ZIP final e disponibilizar `SHA256SUMS.txt` junto dele. Esta distribuição não inclui a prévia Electron nem o motor de terceiros.
