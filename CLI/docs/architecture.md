# Arquitetura

Três decisões guiam o código: **zero dependências de runtime**, **um agente puro
com UI plugável** e **uma única geometria de marca** para SVG, PNG e terminal.

## Fluxo de um turno

```
App (src/cli/app.ts)
  ├─ expandMentions()          @arquivo vira <attached_files>
  ├─ runAgent()                loop, eventos assíncronos
  │    ├─ provider.chat()      SSE -> text/reasoning/tool_call/usage/stop
  │    ├─ createToolExecutor() permissão -> run() -> resultado
  │    └─ messages.push()      assistant + tool_result
  └─ UI                       markdown, cartões, spinner, statusline
```

`runAgent` não conhece terminal: recebe `executeTool` e emite eventos. Isso permite
reutilizar exatamente o mesmo loop no modo interativo (`app.ts`), no modo `-p`
(`print.ts`) e nos testes (provider scripted).

## Módulos

| Caminho | Responsabilidade |
| --- | --- |
| `src/cli/main.ts` | parse de argumentos, subcomandos, onboarding, MCP |
| `src/cli/app.ts` | REPL, histórico, completude, interrupts, comandos |
| `src/cli/ui.ts` | banner, cartões de ferramenta, diff, diálogo de permissão |
| `src/core/agent.ts` | loop de turnos, retry, agregação de uso |
| `src/core/tool-runner.ts` | gate de permissão + execução + normalização de erro |
| `src/core/agent-files.ts` | subagentes definidos em `.nexuscode/agents/*.md` |
| `src/core/checkpoints.ts` | checkpoints por turno usados por `/rewind` |
| `src/core/hooks.ts` | hooks `PreToolUse`/`PostToolUse`/`UserPromptSubmit` |
| `src/core/compact.ts` | resumo de contexto com ponto de corte seguro |
| `src/core/sessions.ts` | persistência de mensagens, plano e custo |
| `src/core/backups.ts` | backups por sessão e `/undo` |
| `src/ui/markdown.ts` | streaming de Markdown seguro para ANSI |
| `src/ui/logo.ts` | rasterização SDF do logo em half blocks |
| `src/llm/*` | Anthropic, OpenAI-compatível, mock, parser SSE |
| `src/tools/*` | as 11 ferramentas + permissões de assunto |
| `src/mcp/client.ts` | JSON-RPC sobre stdio |

## Contratos

- **Mensagens** são blocos (`text`, `tool_use`, `tool_result`) — o formato mais
  próximo de ambos os provedores, sem tradução a cada turno.
- **Ferramenta** = `{ name, description, inputSchema, category, readOnly, title, run }`.
  `category` e `readOnly` alimentam o motor de permissões; o resto é usado pela UI.
- **Eventos** do agente: `turn_start`, `text`, `reasoning`, `tool_use`, `tool_result`,
  `usage`, `warning`, `error`, `stop`, `max_turns`.
- **Provider** = `chat(params): AsyncGenerator<StreamEvent>`; a UI nunca vê JSON bruto.

## Streaming de Markdown

`MarkdownStream` recebe deltas e processa linha a linha. Sem newline, quebra no
último espaço antes da largura para não partir palavras; o resto fica no buffer até
fechar a linha. Cercas de código são destacadas por um highlighter regex próprio, e
todo texto é medido com `stringWidth` que ignora ANSI.

## Logo

`src/ui/brand.ts` guarda a geometria normalizada (tile arredondado, anel, três
cápsulas do N, faísca). `tools/brand/build.py` usa a mesma especificação para gerar
SVG/PNG; `src/ui/logo.ts` faz SDF + amostragem 3×3 e escreve `▀` com cor de frente
e de fundo. Abaixo de ~2 px de anel, troca o anel por uma borda de 1 px para não
gerar ruído.

## Extensões

- **Nova ferramenta**: crie o objeto em `src/tools/`, registre em `src/tools/index.ts`
  e (opcional) trate o `display` em `src/cli/ui.ts`.
- **Novo provedor**: implemente `LlmProvider` e adicione ao `createProvider` em
  `src/llm/index.ts`, mais a URL padrão e o label.
- **Novo comando de barra**: adicione um `SlashCommand` em `src/commands/index.ts`;
  ações que mexem no app passam pela interface `CommandHost`. Comandos do usuário
  vêm de arquivos (`src/commands/custom.ts`) e não precisam de código.
- **Subagente em arquivo**: nenhum código — `.nexuscode/agents/*.md` é lido por
  `src/core/agent-files.ts` e vira `subagent_type` na ferramenta `Task`.
- **Hooks**: `src/core/hooks.ts` executa comandos de shell em `PreToolUse`,
  `PostToolUse` e `UserPromptSubmit`; o `tool-runner` chama antes/depois da
  ferramenta e o `App` antes do turno. Código 2 bloqueia a ação.
- **Memória**: `src/core/memory.ts` lê e escreve os arquivos de instrução;
  `findMemoryFiles` (em `project.ts`) os injeta no prompt em cada turno.
- **Novo tema**: adicione um `Theme` em `src/ui/theme.ts`; nada mais precisa mudar.
- **Novo MCP**: só configuração — nenhum código.

## Testes

`node:test` cobre o que costuma quebrar: permissões, glob, diff, SSE, conversão de
provedores (com `fetch` falso), loop do agente, ferramentas em diretório temporário,
layout ANSI e igualdade entre Markdown em chunk e de uma vez, mais o frame do
editor (colunas de terminal, emoji, escadas CSI). `npm test` roda 159 testes sem rede.

## Decisões e trade-offs

- **Sem Ink/React**: menos deps, controle total do ANSI, código de layout explícito.
  O custo é reimplementar editor de linha, wrap e spinner — feito em `src/ui/`.
- **Paralelismo só para leitura**: ferramentas `readOnly` independentes rodam juntas
  (`agent.parallel`, `agent.maxConcurrency`); escritas e `Bash` continuam em série,
  o que mantém as permissões legíveis e o transcript determinístico.
- **Contexto por estimativa**: `chars / 3.6` é barato e suficiente para disparar
  compactação; o provedor continua sendo a fonte da verdade dos tokens.
