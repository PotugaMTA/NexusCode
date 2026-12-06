# CLI NexusCode

`nexuscode.cmd` abre a CLI TypeScript do projeto (`CLI/dist/cli.js`) com a interface, logótipo e título NexusCode. Requer Node.js 20.11 ou superior. Para gerar o bundle, execute `npm run build --prefix CLI` na raiz.

```powershell
.\Launcher\nexuscode.cmd
.\Launcher\nexuscode.cmd --help
```

O menu `NexusCode.cmd` na raiz também abre esta CLI. O diretório de trabalho atual é preservado. Configuração e sessões seguem o armazenamento nativo da CLI NexusCode, com override `NEXUSCODE_HOME`; não são importadas automaticamente do motor copiado.

## Instalação opcional

```powershell
.\Launcher\install-nexuscode-cli.ps1
# Apenas se quiser adicionar ao PATH:
.\Launcher\install-nexuscode-cli.ps1 -AddToPath
```

O instalador copia o bundle JavaScript, metadados e recursos. Não copia o motor Gambiarra. Pode testar com `-InstallRoot` numa pasta separada.

## Motor copiado

O antigo atalho foi preservado em `gambiarra-local.cmd`. Esse abre o executável original com dados isolados e conserva a marca e funções Gambiarra. O Desktop Electron continua a usar esse motor. Alterar o atalho principal não transforma esse executável em NexusCode nem replica todas as suas funções na CLI TypeScript.
