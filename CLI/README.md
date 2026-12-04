<p align="center">
  <img src="assets/logo-256.png" width="120" alt="NexusCode" />
</p>

<h1 align="center">NexusCode</h1>

<p align="center">
  <strong>Programação agêntica no terminal. Verde por design.</strong><br/>
  <sub>Um CLI de código aberto, sem framework de UI, com ferramentas reais, permissões explícitas e identidade própria.</sub>
</p>

<p align="center">
  <img src="docs/screens/demo.png" width="780" alt="Sessão do NexusCode criando um endpoint e verificando com o Bash" />
</p>

---

## O que é

NexusCode é um CLI de programação agêntica: você descreve a tarefa, ele lê o projeto, edita arquivos, roda comandos e verifica o que fez — mostrando cada passo no terminal, com permissões explícitas antes de tocar no seu código.

- **Agente de verdade** — loop de turnos com chamadas de ferramentas, resultados reais e verificação.
- **Grátis e local primeiro** — Ollama, LM Studio, llama.cpp e vLLM sem chave; Groq, Gemini, Mistral, Cerebras e OpenRouter `:free` no onboarding.
- **Subagentes e paralelismo** — `Task` delega exploração para um contexto separado; leituras independentes rodam juntas.
- **11 ferramentas nativas** — `Read`, `Write`, `Edit`, `MultiEdit`, `Bash`, `Glob`, `Grep`, `LS`, `WebFetch`, `TodoWrite`, `Task`.
- **Saída de comando visível** — o cartão de `Bash` mostra as primeiras linhas do stdout/stderr, não só o código de saída.
- **MCP** — conecte servidores Model Context Protocol por stdio e as ferramentas entram no mesmo loop.
- **4 modos de permissão** — `plan`, `ask`, `accept-edits`, `yolo`, com regras `allow`/`deny` por ferramenta e argumento.
- **Qualquer provedor** — Anthropic, OpenAI, DeepSeek, OpenRouter, os grátis acima, runtimes locais ou qualquer endpoint compatível com a API da OpenAI.
- **Sessões que sobrevivem** — histórico, retomada, custo, compactação automática de contexto e `/undo` para desfazer edições.
- **Completion de shell** — bash, zsh e fish, incluindo ids de sessão e modelos.
- **Identidade verde** — paleta *nexus*, logo desenhada em half blocks no próprio terminal, 4 temas e zero dependências de runtime.

## Instalação

A distribuição deste projeto é o código deste repositório. O nome `nexuscode` no
registro npm não foi verificado como pertencente a este projeto; não use pacotes
homônimos como fonte de instalação.

Recomendado: **Node.js 22.13+ ou 24** e Git. O bundle requer Node.js 20.11+;
o desenvolvimento e os testes usam a execução nativa de TypeScript no Node 22.13+.

```bash
git clone https://github.com/PotugaMTA/NexusCode.git
cd NexusCode/CLI
npm ci
npm run build
node bin/nexuscode.js --help
```

Para disponibilizar o comando `nexuscode` no terminal:

```bash
npm link
nexuscode
```

Sem instalação global, use `node bin/nexuscode.js`. Para empacotar localmente:
`npm pack`; isso não publica nada no npm.

```bash
nexuscode demo     # tour offline em workspace temporário, sem API key
nexuscode doctor   # diagnóstico de instalação, auth, git e shell
```

No primeiro uso, o onboarding permite escolher o provedor. Chaves salvas ficam
em texto simples em `~/.nexuscode/auth.json`; veja [segurança](../SECURITY.md).

## Primeiros passos

```bash
cd meu-projeto
nexuscode
```

Dentro da sessão:

```
❯ explique a arquitetura deste projeto e aponte os riscos

❯ /init          # gera NEXUSCODE.md com comandos e convenções reais do repositório
❯ /plan          # entra em modo somente-leitura para desenhar a mudança
❯ /model         # troca de modelo sem reiniciar
❯ /cost          # tokens, custo estimado e uso do contexto
❯ !npm test      # roda no shell do projeto, com permissão, sem chamar o modelo
```

Anexe arquivos com `@`:

```
❯ @src/server.ts adicione um endpoint /health e verifique
```

Para repetir um pedido, digite uma palavra no prompt e pressione **Ctrl+R**. Cada toque recupera uma mensagem anterior que contém a palavra. Edite o resultado e pressione Enter para enviar.

Em terminais interativos, a conversa ocupa uma área própria e a caixa de mensagem
fica fixa embaixo. **Page Up / Page Down** percorrem o histórico, inclusive durante
a geração. Você pode digitar o próximo pedido enquanto o modelo responde; ele
fica como rascunho até pressionar Enter depois da resposta. Rascunhos longos
quebram em várias linhas e acompanham o redimensionamento do terminal.
A tela mantém até 2.000 linhas em memória; a sessão completa continua salva em disco.
Para usar a saída tradicional (por exemplo, com leitores de tela), defina
`NEXUSCODE_INLINE=1`. Pipes, modo `-p` e terminais `TERM=dumb` preservam a saída linear.

Para integrar a lista de modelos com outros aplicativos:

```sh
nexuscode models --remote --provider ollama --output-format json
```

No CMD, você também pode passar texto UTF-8 diretamente ao Ollama. O primeiro comando lê o pedido de um arquivo. O segundo combina uma instrução com a saída do Git. O limite de entrada por pipe é 1 MiB.

```cmd
node bin\nexuscode.js -p --provider ollama --model qwen3:4b-instruct < pedido.txt
git diff | node bin\nexuscode.js -p --stdin "Resuma as mudanças" --provider ollama --model qwen3:4b-instruct
```

## Provedores

O onboarding abre pelo caminho mais barato — **local** — e só então oferece nuvem grátis, APIs pagas e endpoints próprios. Modelos são descobertos ao vivo no `/models` do provedor sempre que ele expõe esse endpoint.

| Grupo | Provedor | Chave | Endpoint padrão |
| --- | --- | --- | --- |
| local | Ollama | sem chave | `http://localhost:11434/v1` |
| local | LM Studio | sem chave | `http://localhost:1234/v1` |
| local | llama.cpp | sem chave | `http://localhost:8080/v1` |
| local | vLLM | sem chave | `http://localhost:8000/v1` |
| grátis | Groq | `GROQ_API_KEY` | `https://api.groq.com/openai/v1` |
| grátis | Google Gemini | `GEMINI_API_KEY` | `https://generativelanguage.googleapis.com/v1beta/openai` |
| grátis | Mistral | `MISTRAL_API_KEY` | `https://api.mistral.ai/v1` |
| grátis | Cerebras | `CEREBRAS_API_KEY` | `https://api.cerebras.ai/v1` |
| grátis | OpenRouter (modelos `:free`) | `OPENROUTER_API_KEY` | `https://openrouter.ai/api/v1` |
| pago | Anthropic | `ANTHROPIC_API_KEY` | `https://api.anthropic.com` |
| pago | OpenAI | `OPENAI_API_KEY` | `https://api.openai.com/v1` |
| pago | DeepSeek | `DEEPSEEK_API_KEY` | `https://api.deepseek.com/v1` |
| pago | xAI / Grok | `XAI_API_KEY` | `https://api.x.ai/v1` |
| pago | Together AI | `TOGETHER_API_KEY` | `https://api.together.ai/v1` |
| pago | Fireworks AI | `FIREWORKS_API_KEY` | `https://api.fireworks.ai/inference/v1` |
| próprio | Custom | `NEXUSCODE_API_KEY` | `providers.custom.baseURL` |
| local | Nexus Local | sem chave | `http://127.0.0.1:8765/v1` |

Para configurar sem editar JSON, execute `nexuscode providers configure` ou
`nexuscode providers configure together`. Escolha o provedor, confirme a URL base,
informe o ID do modelo e cole a chave no campo oculto. Enter no campo da chave
mantém uma credencial existente. A configuração passa a ser o padrão da CLI.
No Desktop, use **Configurar** ao lado do provedor; a lista é compartilhada com a CLI.
Depois, **Modelos ↻** ou `nexuscode models --remote` verifica a conexão sem enviar uma conversa.

Use a URL base da API, não o link do site nem o caminho `/chat/completions`.
Endpoints próprios devem implementar a API OpenAI Chat Completions. A descoberta
de modelos depende de `/models`; se indisponível, informe o modelo manualmente.
Os novos presets não fixam um modelo: use um ID disponível na sua conta.

URLs remotas exigem HTTPS; HTTP só é aceito em `localhost`, `127.0.0.1` e `[::1]`.
Não coloque chaves na URL ou nos argumentos do terminal. `NEXUSCODE_API_KEY` agora
se aplica apenas a `custom`; para outros provedores, use a variável específica da tabela.
Chaves continuam no arquivo local `auth.json` em texto simples, protegido pelas
permissões do sistema. Não o adicione ao Git.

As integrações seguem as APIs documentadas de [Grok](https://docs.x.ai/developers/rest-api-reference),
[Together AI](https://docs.together.ai/docs/inference/openai-compatibility) e
[Fireworks](https://docs.fireworks.ai/tools-sdks/openai-compatibility).

Para conversar com a LLM treinada no seu PC, abra **Iniciar Nexus.cmd** na pasta do projeto LLM e execute `nexuscode --provider nexuslocal --model nexus-python-v1`. Escolha no painel qual versão avaliada usar.

```bash
nexuscode providers        # local detectado, grátis, pagos e qual é o padrão
nexuscode local            # sobe? lista modelos locais e o comando pronto
nexuscode models --remote --provider groq   # catálogo ao vivo
nexuscode auth login                       # menu com os provedores grátis
nexuscode --provider ollama --model qwen3-coder
```

<p align="center">
  <img src="docs/screens/providers.png" width="640" alt="nexuscode providers" />
</p>

Para rodar local: `ollama pull qwen3-coder` (ou LM Studio na porta 1234, `llama-server` em 8080, `vllm serve` em 8000). O NexusCode detecta quem estiver no ar e sugere o comando exato. Runtimes locais custam zero, não pedem chave e não saem da máquina — a escolha padrão para trabalho offline.

Detalhes, endpoints e chaves em [docs/providers.md](docs/providers.md).

## Permissões

O agente nunca executa algo destrutivo sem passar pelo motor de permissões.

| Modo | Leitura | Edições | Comandos / rede |
| --- | --- | --- | --- |
| `plan` | ✅ | ❌ | ❌ |
| `ask` *(padrão)* | ✅ | pergunta | pergunta |
| `accept-edits` | ✅ | ✅ | pergunta |
| `yolo` | ✅ | ✅ | ✅ |

Regras aceitam glob no argumento:

```json
{
  "permissions": {
    "mode": "ask",
    "allow": ["Bash(npm test *)", "Bash(git status)", "Edit(src/**)"],
    "deny": ["Bash(git push *)", "Read(.env)"]
  }
}
```

Comandos reconhecidamente perigosos (`rm -rf /`, `mkfs`, `curl | bash`, `git push --force`, …) ganham alerta alto no diálogo. Dois `Ctrl+C` encerram; `Esc` interrompe o turno. `Ctrl+←`/`Ctrl+→` movem por palavra e `!comando` executa no shell do projeto pelo mesmo gate.

## Ferramentas

| Ferramenta | O que faz | Limite |
| --- | --- | --- |
| `Read` | lê arquivos com numeração de linhas | 4 000 linhas / 2 MB |
| `Write` | cria ou substitui arquivo, com backup | — |
| `Edit` | troca exata de string, exige unicidade | — |
| `MultiEdit` | várias trocas atômicas no mesmo arquivo | — |
| `Bash` | roda shell com timeout e kill de árvore | 10 min |
| `Glob` | encontra caminhos por padrão | 500 |
| `Grep` | regex em conteúdo, com contexto | 1 000 |
| `LS` | árvore do diretório com tamanhos | 1 000 |
| `WebFetch` | URL → texto, bloqueia rede local | 2 MB |
| `TodoWrite` | mantém o plano visível da sessão | — |
| `Task` | delega a um subagente (`explore` somente leitura ou `general`) | 2 níveis |

Toda edição guarda backup em `~/.nexuscode/backups/<sessão>/`, então `/undo` restaura o estado anterior — inclusive apagando arquivos criados.

## MCP

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "..." }
    }
  }
}
```

As ferramentas aparecem como `mcp__github__<tool>` e passam pelo mesmo motor de permissões (categoria `execute`). `nexuscode mcp` lista o que carregou.

## Estender

Quatro extensões sem escrever código, detalhadas em [docs/extending.md](docs/extending.md):

- **Subagentes em arquivo** — cada `.md` em `.nexuscode/agents/` ou `~/.nexuscode/agents/` define um subagente com `name`, `description`, `tools`/`model` opcionais e o corpo como system prompt; o modelo o chama via `Task` com `subagent_type`.
- **Comandos próprios** — cada `.md` em `.nexuscode/commands/` (projeto) ou `~/.nexuscode/commands/` (usuário) vira um comando de barra, com frontmatter `description`/`argument-hint` e `$ARGUMENTS`, `$1`…`$9`.
- **Hooks** — comandos de shell em `hooks.PreToolUse`, `hooks.PostToolUse` e `hooks.UserPromptSubmit`; recebem JSON no stdin e bloqueiam a ação com código `2`.
- **Memória** — `/memory` lista os arquivos de instrução carregados, `/memory add <texto>` e `# texto` acrescentam uma linha ao `NEXUSCODE.md` do projeto. `~/.nexuscode/NEXUSCODE.md` vale para todos os projetos.

Além disso, `/rewind` lista os turnos salvos e volta a conversa ao estado anterior a um deles (os arquivos ficam como estão; use `/undo` para edições).

```json
{
  "hooks": {
    "PostToolUse": [{ "matcher": "Edit|Write", "command": "npx prettier --write ." }]
  }
}
```

## Comandos

| Comando | Função |
| --- | --- |
| `nexuscode` | sessão interativa |
| `nexuscode -p "…"` | modo não interativo (`text`, `json`, `stream-json`) |
| `nexuscode -c` / `resume [id]` | retoma a última sessão ou uma específica |
| `nexuscode demo` | tour offline com ferramentas reais |
| `nexuscode init` | escreve `NEXUSCODE.md` |
| `nexuscode doctor` | diagnóstico completo |
| `nexuscode auth login/status/logout` | credenciais |
| `nexuscode config get/set/list/path` | configuração |
| `nexuscode models` / `theme` / `sessions` / `mcp` | catálogos |

Dentro da sessão: `/help`, `/clear`, `/compact`, `/cost`, `/model`, `/provider`, `/theme`, `/permissions`, `/plan`, `/init`, `/memory`, `/rewind`, `/resume`, `/sessions`, `/export`, `/doctor`, `/about`, `/login`, `/logout`, `/tools`, `/mcp`, `/status`, `/undo`, `/config`, `/shortcuts`, `/quit`.

Além desses, qualquer arquivo em `.nexuscode/commands/` vira um comando (`/review`, `/git:commit`, …) — veja [Comandos próprios, hooks e memória](docs/extending.md).

## Configuração

`~/.nexuscode/config.json` (criado sob demanda):

```json
{
  "version": 1,
  "provider": "anthropic",
  "model": "claude-sonnet-4-5",
  "theme": "nexus",
  "permissions": { "mode": "ask", "allow": [], "deny": [] },
  "agent": {
    "maxTurns": 40,
    "maxTokens": 8192,
    "temperature": null,
    "streaming": true,
    "parallel": true,
    "maxConcurrency": 4,
    "subagentMaxTurns": 16,
    "maxConcurrentSubagents": 3
  },
  "context": { "autoCompact": true, "compactAt": 0.82, "keepRecentMessages": 6 },
  "ui": { "logo": true, "tips": true, "statusline": true, "reasoning": false, "markdown": true, "animations": true },
  "hooks": {},
  "mcpServers": {},
  "providers": {},
  "telemetry": false
}
```

Variáveis: `NEXUSCODE_HOME`, `NEXUSCODE_PROVIDER`, `NEXUSCODE_MODEL`, `NEXUSCODE_THEME`, `NEXUSCODE_PERMISSION_MODE`, `NEXUSCODE_MAX_TURNS`, `NEXUSCODE_BASE_URL`, `NEXUSCODE_SHELL`, `NO_COLOR`.

## Sessões, contexto e custo

Cada turno começa mostrando modelo, diretório, branch e uso estimado. Quando o contexto passa de 82%, o NexusCode resume os turnos antigos e segue — o resumo substitui as mensagens, preservando pares de ferramenta. `/compact` faz o mesmo sob demanda; `/export` grava o transcript em Markdown.

Sessões ficam em `~/.nexuscode/sessions/*.json`. Use `/sessions menus` dentro da CLI ou `nexuscode sessions menus` no terminal para buscar por título, ID, modelo ou caminho do projeto. Adicione `--output-format json` ao comando de terminal para obter os resultados em JSON.

Use `/resume <id>` em uma conversa ou `nexuscode resume <id>` no terminal. Em scripts, `nexuscode -p "Continue a revisão" --resume <id>` reabre a sessão indicada. Passe apenas `--resume` ou `-c` para retomar a mais recente. A CLI usa o diretório, o provedor e o modelo salvos por padrão. As opções `--cwd`, `--provider` e `--model` permitem trocar esses valores na execução.

Use `nexuscode sessions --show <id>` para ler as mensagens salvas. Com `--output-format json`, o comando retorna as mensagens e os dados da sessão. O NexusCode Desktop usa esse formato para abrir o histórico.

## Identidade visual

| Asset | Uso |
| --- | --- |
| [`assets/logo.svg`](assets/logo.svg) | marca vetorial (tile arredondado, anel e N em gradiente) |
| [`assets/logo-1024.png`](assets/logo-1024.png) | ícone para docs, favicon, social |
| [`assets/wordmark.svg`](assets/wordmark.svg) | assinatura tipográfica |
| [`docs/banner.png`](docs/banner.png) | banner do repositório |
| [`docs/screens/demo.png`](docs/screens/demo.png) | sessão completa renderizada a partir do ANSI real |

O logo não é uma imagem no terminal: `src/ui/logo.ts` rasteriza a mesma geometria do SVG em **half blocks truecolor**, então a marca aparece nítida em qualquer tamanho. As cores vivem em `src/ui/theme.ts` (temas *nexus*, *ember*, *ocean*, *mono*).

<p align="center">
  <img src="docs/screens/doctor.png" width="640" alt="nexuscode doctor" />
</p>

## Privacidade

- Chaves ficam em texto simples em `~/.nexuscode/auth.json` ou em variáveis de ambiente. O provedor escolhido recebe os dados da conversa; ferramentas e comandos autorizados também podem acessar arquivos e variáveis do seu usuário.
- Sem telemetria, sem analytics, sem telefone para casa.
- `WebFetch` valida endereços públicos na conexão DNS e nos redirecionamentos, limita a resposta a 2 MB durante a leitura e recusa credenciais na URL. Veja os limites em [SECURITY.md](../SECURITY.md).
- `Bash` herda seu ambiente, mas roda com `PAGER=cat` e `GIT_TERMINAL_PROMPT=0` para não travar esperando input.

## Desenvolvimento

```bash
npm ci
npm run dev          # roda direto do TypeScript (Node >= 22.13)
npm run typecheck    # tsc --noEmit
npm test             # suíte offline com node:test
npm run build        # bundle único em dist/cli.js
npm run brand        # regenera logo/banner (Python + Pillow)
npm run screenshot   # converte um .ansi em PNG de terminal
```

O TUI também é testável sem teclado: `python tools/screenshot/tty_test.py` sobe um
pseudo-terminal (pywinpty) e valida banner, prompt, resposta, `/cost`, `/help` e saída.

```
src/
  cli/       entrada, app, UI, onboarding, doctor, print, demo
  core/      agente, config, auth, sessões, permissões, diff, compactação
  llm/       Anthropic, OpenAI-compatível, mock, SSE
  tools/     Read/Write/Edit/MultiEdit/Bash/Glob/Grep/LS/WebFetch/TodoWrite
  mcp/       cliente MCP por stdio
  commands/  comandos de barra
  ui/        tema, logo, markdown, layout, input, spinner
```

Sem React, sem Ink, sem dependências de runtime: o terminal é desenhado com ANSI puro. Arquitetura e pontos de extensão em [docs/architecture.md](docs/architecture.md).

## Limitações honestas

- Modelos e preços do registry são um retrato do momento; endpoints mudam. Ajuste em `src/core/models.ts` ou use `--model`.
- Subagentes param em dois níveis e só o `explore` é somente leitura; o paralelismo cobre ferramentas de leitura — escritas e `Bash` rodam em série para manter as permissões legíveis.
- O modo `-p` não pergunta nada: em `ask`/`accept-edits`, ferramentas que exigiriam aprovação são negadas com uma explicação ao modelo.
- Windows usa Git Bash quando existe, senão `cmd.exe`; defina `NEXUSCODE_SHELL` para PowerShell.
- `WebFetch` faz extração de texto simples — não executa JavaScript de páginas.

## Licença

MIT © NexusCode. Veja [LICENSE](LICENSE).
