<p align="center">
  <img src="branding/logo-256.png" width="112" height="112" alt="Nexus Logo" />
</p>

<h1 align="center">Nexus</h1>

<p align="center">
  Agente de codigo open source com <strong>CLI (TUI)</strong> e <strong>Desktop</strong> para Windows, baseado no <a href="https://github.com/anomalyco/opencode">OpenCode</a> (Licenca MIT).
</p>

---

## O que vem incluido

- **Nexus CLI (`nexus`)**: interface interativa no terminal (TUI) com wordmark verde, gerenciamento de sessoes, edicao de arquivos, execucao de comandos, MCP servers e suporte a varios provedores de IA (Anthropic, OpenAI, Google, Ollama, OpenRouter, etc.).
- **Nexus Desktop (`Nexus.exe`)**: aplicativo Electron completo com a mesma engine da CLI integrada, icone verde do Nexus, terminal embutido, visualizacao de diffs, abas e historico compartilhado.
- **Dados isolados**: configuracoes, sessoes e cache ficam separados em `nexus` (`~/.config/nexus`, `~/.local/share/nexus` e `%APPDATA%\ai.nexuscode.desktop`), sem conflitar com outras instalacoes.
- **Auto-update seguro**: atualizacoes automaticas do upstream sao desativadas por padrao para evitar sobrescrever o Nexus.

## Instalacao rapida (Windows)

Basta clonar o repositorio e executar **`Instalar.cmd`** (nao precisa de administrador):

```powershell
git clone https://github.com/PotugaMTA/NexusCode.git
cd NexusCode
.\Instalar.cmd
```

O instalador faz tudo automaticamente:
1. Usa o Bun `1.4.4` (ou baixa uma copia local temporaria em `_tools/` se necessario).
2. Instala as dependencias e compila a **CLI (`windows-x64-baseline`)** e o **Nexus Desktop (`Nexus.exe`)**.
3. Instala em `%LOCALAPPDATA%\Programs\Nexus`.
4. Adiciona os comandos `nexus` e `nexuscode` ao `PATH` do usuario.
5. Cria o atalho **Nexus** na Area de Trabalho e no Menu Iniciar.

Depois de instalar:
- Clique no atalho **Nexus** para abrir o Desktop.
- Ou abra um novo terminal e digite `nexus` (ou use `Nexus.cmd` na raiz do projeto).

Para verificar a versão, execute Nexus.cmd cli --version no CMD. Ao reinstalar, feche o Nexus. A instalação anterior fica guardada em %LOCALAPPDATA%\Programs\Nexus-backup-<id> para recuperação manual.

## Compilar sem instalar

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build.ps1
```

A saida pronta para uso fica em `dist/desktop/app/`.

## Personalizar icones e marca

Os scripts em `branding/` geram todos os PNGs, `.ico` e SVGs verdes do Nexus:

```powershell
python branding/make_icons.py
python branding/apply_branding.py
```

## Estrutura do repositorio

- `packages/` — codigo-fonte da CLI, TUI, Desktop, UI e nucleo do agente.
- `branding/` — gerador de icones verdes do Nexus (`make_icons.py` e `apply_branding.py`).
- `scripts/` — scripts de build e instalacao para Windows (`build.ps1` e `install.ps1`).
- `Instalar.cmd` / `Nexus.cmd` — instalador e menu rapido de inicializacao.

> A versao anterior (CLI TypeScript propria + Desktop WPF v1.2.0) foi preservada na branch [`legacy-v1.2-wpf`](https://github.com/PotugaMTA/NexusCode/tree/legacy-v1.2-wpf).

## Licenca e creditos

Distribuido sob a [Licenca MIT](LICENSE).  
Baseado no projeto open source [OpenCode](https://github.com/anomalyco/opencode) (Copyright Anomaly Innovations, Inc., MIT).
