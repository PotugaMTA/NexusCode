# NexusCode — prévia local Electron

Esta pasta é uma adaptação **local e experimental de artefactos compilados** da instalação GambiarraCode, não o código-fonte completo de um novo Desktop. A instalação e `opencode-cli.exe --version` identificam a origem como **GambiarraInfinite V4.3 / gambiarra v4.3.0**, não V5. O executável do motor não foi modificado.

## Testar

Na raiz do projeto, `NexusCode.cmd` oferece um menu Desktop/CLI. Também aceita `NexusCode.cmd desktop` ou `NexusCode.cmd cli` para abrir diretamente.

Abra `NexusCode.cmd` nesta pasta ou execute `npm start`. O launcher usa o Electron já instalado em `%LOCALAPPDATA%\Programs\GambiarraCode\electron\electron.exe`; também aceita `./start.ps1 -ElectronPath caminho\electron.exe`.

Para uma sessão de teste separada:

```powershell
./Desktop/start.ps1 -DataRoot "$env:TEMP\nexuscode-meu-teste"
```

Por omissão, Desktop e `Launcher/gambiarra-local.cmd` usam `%APPDATA%\NexusCode\xdg`. As pastas internas `opencode` e os nomes IPC legados são necessários ao protocolo do motor. A CLI TypeScript original em `CLI/` continua independente; o Desktop WPF anterior foi preservado em `Desktop-WPF/`.

## O que foi corrigido

- Arranque real com `bootstrap.mjs`, sem depender de scripts Bun/monorepo ausentes.
- Nome, logótipo, identificação da aplicação e links de suporte NexusCode.
- Cantos de 14 px na janela restaurada, sem recorte quando maximizada; região recalculada só quando tamanho/estado mudam. Usa [Electron setShape](https://www.electronjs.org/docs/latest/api/browser-window/#winsetshaperects-windows-linux-experimental), isolado em `window-appearance.mjs`.
- Dados e configuração separados da instalação original; sem importar credenciais de bases legadas.
- Atualizador do programa original inativo nesta prévia; sem porta de depuração aberta por omissão.
- Controlos copiados de Auto JB e reset de identidade não são disponibilizados.
- Testes dos handlers de atualização, descoberta de credenciais e referências relativas dos módulos.

`npm run adapt` reaplica as alterações documentadas em `tools/adapt-local.mjs`; falha se os trechos esperados do bundle forem diferentes. `npm test` verifica a geometria sem artefactos externos; `npm run test:local` inclui os bundles locais. Não existe `build` do Electron nesta cópia: faltam os fontes originais e o monorepo. `upstream-package.json` conserva os metadados da aplicação instalada.

## Limites verificados

- A CLI binária continua a apresentar o nome Gambiarra e versão 4.3.0. O wrapper NexusCode não muda strings nem funcionalidades internas do executável.
- O launcher mostra NexusCode no título do terminal e na mensagem inicial. `--nexus-version` identifica o launcher; `--version` continua a informar a versão real do motor.
- O arranque, ecrã inicial, seletor de modelos e diálogo de provedores foram observados a funcionar. Não foram validadas todas as integrações, geração de imagens, plugins ou respostas de serviços externos. As indicações “Free/Infinite” vêm do bundle e não constituem garantia de acesso ou disponibilidade.
- A análise REA foi estática e parcial (main e preload). Não certifica a segurança do executável nativo nem de todas as dependências.
- `out/`, o motor compilado e `node_modules/` ficam fora do Git. Isto não é um pacote distribuível/recompilável a partir do repositório. A autoria original e as licenças de terceiros não são transferidas pela troca do nome.

Só os scripts próprios e a documentação desta integração são publicados. Os artefactos extraídos permanecem locais.

## CLI principal atual

O menu da raiz agora abre a CLI NexusCode com fonte em `CLI/`. O atalho do motor copiado passou para `Launcher/gambiarra-local.cmd`. O Desktop Electron mantém o seu motor e as suas configurações separados da CLI principal.
