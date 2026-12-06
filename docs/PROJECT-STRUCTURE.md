# Estrutura do NexusCode

| Pasta | Conteúdo | Publicação |
|---|---|---|
| `CLI/` | CLI NexusCode, código TypeScript, testes e documentação | Fonte e lockfile; sem build/dependências |
| `Desktop-WPF/` | Desktop NexusCode compilável, .NET 8, motor CLI partilhado | Fonte e testes; sem executável/build |
| `Launcher/` | Atalho e instalador da CLI NexusCode | Scripts |
| `Desktop/` | Integração opcional com uma prévia Electron local | Apenas scripts de adaptação e testes próprios |
| `docs/` | Organização e revisões | Documentação |
| `.github/` | Testes de integração contínua | Workflows |

`NexusCode.cmd` é o menu Windows: Desktop ou CLI. A CLI principal usa `CLI/dist/cli.js`. O Desktop abre a prévia Electron quando os artefactos locais estão presentes; num clone limpo abre o WPF previamente compilado. A mensagem de erro indica como compilar se faltar o executável.

## Identidade e terceiros

A prévia Electron usa um motor de terceiros identificado como Gambiarra V4.3. Não é uma implementação NexusCode da V5. O atalho explicitamente separado `Launcher/gambiarra-local.cmd` conserva esse motor para avaliação local. Nomes de protocolos e créditos de origem não devem ser substituídos por afirmações de autoria NexusCode.

Os diretórios `Desktop/out/`, `Desktop/resources/`, os `node_modules/`, os metadados originais e o relatório de investigação local não acompanham o Git. Nenhum binário do motor copiado é necessário para compilar a CLI ou o WPF. A licença NexusCode não relicencia os componentes externos.

## Verificação

```powershell
npm ci --prefix CLI
npm run typecheck --prefix CLI
npm test --prefix CLI
npm run build --prefix CLI
npm run test:package --prefix CLI
npm test --prefix Desktop
./Desktop-WPF/build.ps1
./Desktop-WPF/test-plan.ps1
```

`npm run test:local --prefix Desktop` verifica adicionalmente os artefactos extraídos, quando presentes. Esses testes não são um requisito para um clone limpo.
