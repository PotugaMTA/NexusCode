# Estender o NexusCode

Quatro extensões não exigem código: **subagentes em arquivo**, **comandos
próprios**, **hooks** e **memória de projeto**. Todas são arquivos ou configuração,
então continuam funcionando em qualquer projeto e em qualquer modelo.

## Comandos próprios

Um arquivo Markdown vira um comando de barra. Basta criar:

```
<projeto>/.nexuscode/commands/review.md     → /review     (só neste projeto)
~/.nexuscode/commands/daily.md              → /daily      (todos os projetos)
```

```markdown
---
description: Revisa o diff pendente
argument-hint: [caminho]
---
Revise $ARGUMENTS procurando bugs, casos de borda e testes faltando.
Leia os arquivos antes de opinar. Termine com uma lista de correções.
```

- `description` e `argument-hint` aparecem em `/help` e na completion do Tab.
- `$ARGUMENTS` (ou `{{args}}`) recebe a linha inteira; `$1`…`$9` os argumentos
  separados, respeitando aspas.
- Sem placeholder, os argumentos são anexados ao final do prompt.
- `@arquivo` continua funcionando dentro do corpo.
- Subpastas criam namespace: `git/commit.md` → `/git:commit`.
- Comando do projeto vence o do usuário com o mesmo nome; um comando embutido
  nunca é sobrescrito.

O corpo é enviado como um turno normal: passa pelas permissões, pelo histórico e
pelo `/export`. Não há execução de shell dentro do arquivo — o comando só
instrui o modelo.

## Subagentes em arquivo

`.nexuscode/agents/*.md` (projeto) e `~/.nexuscode/agents/*.md` (usuário) definem
subagentes especializados. O corpo é o system prompt dele; o frontmatter escolhe o
nome, a descrição e, opcionalmente, ferramentas e modelo.

```markdown
---
name: reviewer
description: Revisa um diff procurando bugs e testes faltando
tools: Read, Grep, Glob
model: claude-sonnet-4-5
---
Você revisa mudanças. Leia os arquivos afetados antes de opinar.
```

O modelo chama `Task` com `subagent_type: "reviewer"`; os agentes disponíveis
aparecem no prompt do sistema. Regras:

- agente do projeto vence o do usuário com o mesmo nome;
- `tools` é uma allow-list (sem ela o subagente recebe todas as ferramentas);
- `model` permite usar um modelo mais barato só para exploração;
- `Task` sem `subagent_type` continua usando os embutidos `explore`/`general`, e um
  nome desconhecido volta como erro com a lista de agentes disponíveis.
- o subagente herda permissões, hooks e memória; ele não aninha mais de dois níveis.

## Hooks

Hooks são comandos de shell executados pelo NexusCode em três momentos. Eles
recebem um JSON no stdin e podem **bloquear** a ação saindo com código `2`.

```json
{
  "hooks": {
    "PreToolUse":  [{ "matcher": "Bash", "command": "node .nexuscode/guard.mjs" }],
    "PostToolUse": [{ "matcher": "Edit|Write", "command": "npx prettier --write ." }],
    "UserPromptSubmit": [{ "command": "node .nexuscode/context.mjs" }]
  }
}
```

| Evento | Quando roda | Efeito do código 2 |
| --- | --- | --- |
| `PreToolUse` | antes de cada ferramenta aprovada | a chamada não executa |
| `PostToolUse` | depois da ferramenta | o turno continua |
| `UserPromptSubmit` | antes de enviar a mensagem | o turno não começa |

O `matcher` é uma expressão regular sobre o nome da ferramenta (`Bash`,
`Edit|Write`, `Read`); vazio ou `*` casa com todas.

Payload no stdin (também exposto em `NEXUSCODE_HOOK_EVENT`,
`NEXUSCODE_HOOK_TOOL` e `NEXUSCODE_SESSION_ID`):

```json
{ "event": "PreToolUse", "tool": "Bash", "input": { "command": "npm test" },
  "cwd": "/projeto", "sessionId": "20261204-…", "result": "exit 0" }
```

- Saída em stdout/stderr volta ao modelo dentro de `<hook_output>` (8 KB no
  máximo); use isso para injetar contexto.
- Qualquer outro código diferente de zero só aparece no transcript; não bloqueia.
- Cada hook tem 60 s e é encerrado depois disso.
- Hooks rodam com as suas permissões e valem também para subagentes e para
  `nexuscode -p`. Trate o arquivo de configuração como código.

## Memória

O prompt carrega, do diretório atual para cima, `NEXUSCODE.md`, `CLAUDE.md`,
`AGENTS.md` e `.nexuscode/instructions.md`, mais o arquivo global
`~/.nexuscode/NEXUSCODE.md` no final da lista.

- `/memory` lista o que está carregado, com caminho e tamanho.
- `/memory add <texto>` acrescenta uma linha ao `NEXUSCODE.md` do projeto.
- `# texto` no prompt faz o mesmo, sem sair da conversa.
- `/init` cria um `NEXUSCODE.md` inicial com comandos e convenções.

Notas valem a partir da próxima mensagem: o snapshot do projeto é invalidado na
escrita.

## Checkpoints e `/rewind`

Cada turno guarda um checkpoint com o índice da conversa antes do prompt.

- `/rewind` sem argumento lista os pontos disponíveis — nada muda.
- `/rewind <n>` volta ao estado anterior àquele turno: o prompt e tudo o que veio
depois saem do histórico, incluindo chamadas e resultados de ferramentas.
- O comando recusa quando o número não existe ou quando não há nada a remover.
- Compactar a conversa invalida os checkpoints anteriores; novos turnos criam novos pontos.
- Os checkpoints ficam salvos na sessão, então continuam valendo depois de
  `nexuscode resume`. O máximo é 50 por sessão.
- **Arquivos não são revertidos**: `/rewind` mexe só no histórico da conversa;
  `/undo` desfaz a última edição de arquivo.

## MCP

Servidores MCP continuam sendo só configuração (`mcpServers` no `config.json`).
Veja `/mcp` e `nexuscode mcp` para conferir o que está conectado.
