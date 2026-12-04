# Ferramentas

Cada ferramenta é um objeto em `src/tools/` com `inputSchema` (JSON Schema enviado
ao modelo), `title()` (texto do spinner) e `run()`. O mesmo registro alimenta o
schema do provedor, o diálogo de permissão e o transcript.

## Read

```
Read(file_path, offset?, limit?)
```

Devolve o arquivo com numeração `N│linha`. Recusa binários e diretórios, lê até
2 MiB e limita a 4 000 linhas por chamada. Arquivos acima de 8 MiB são recusados.
O `offset` permite navegar pelas linhas da parte lida; não ultrapassa o limite
de bytes. A resposta informa quando o conteúdo foi truncado.

## Write

```
Write(file_path, content)
```

Cria diretórios intermediários, faz backup do conteúdo anterior e devolve um diff
(`+n -m`). Escrever exatamente o mesmo conteúdo é no-op.

Se o arquivo já existe, seu conteúdo precisa ser lido por completo antes da
gravação. Erros de leitura, binários e leituras truncadas interrompem a operação
sem alterar o arquivo. Essa proteção também se aplica a `Edit` e `MultiEdit`.

## Edit

```
Edit(file_path, old_string, new_string, replace_all?)
```

Substituição **exata** (incluindo indentação). Se `old_string` casar em mais de um
lugar sem `replace_all`, a chamada falha sem alterar o arquivo. Se não casar, falha
com instrução para reler o arquivo. A comparação ignora o fim de linha: um arquivo
CRLF continua CRLF e o diff mostra só as linhas alteradas, sem reescrever o resto.

## MultiEdit

```
MultiEdit(file_path, edits: [{ old_string, new_string, replace_all? }])
```

Valida todas as edições em memória, aplica em sequência e grava uma vez. Qualquer
falha cancela o lote inteiro.

## Recuperação com `/undo`

`Write`, `Edit` e `MultiEdit` guardam o conteúdo anterior na pasta de estado local.
`/undo` restaura a última versão; se a operação criou um arquivo, remove esse
arquivo. Chamadas sucessivas percorrem os backups em ordem inversa. Backups de
arquivos com o mesmo nome em diretórios diferentes são independentes, inclusive
quando as edições ocorrem no mesmo milissegundo.

Backups inválidos são ignorados. Eles não representam instruções para excluir
arquivos. Em sistemas POSIX, novos backups usam permissões `0600`; no Windows,
o acesso depende das permissões da pasta de estado.

O comando não desfaz comandos executados pelo `Bash` nem alterações externas.
Ele restaura a versão salva mesmo se você tiver editado o arquivo manualmente
depois. Use Git para manter um histórico durável do projeto.

## Bash

```
Bash(command, timeout?, description?)
```

- Shell detectado: `NEXUSCODE_SHELL` / `config.shell` → Git Bash (Windows) → `cmd.exe` → `$SHELL`.
- Roda com `stdio: ['ignore','pipe','pipe']` (comandos interativos travariam).
- Timeout padrão 120 s, máximo 600 s (mínimo 1 s); no estouro, mata a árvore de
  processos e informa o limite que valeu de fato.
- Saída limitada a 400 KB no buffer e 30 KB no retorno ao modelo.
- Código de saída ≠ 0 marca o resultado como erro (o modelo vê e corrige).
- O cartão no terminal mostra as 8 primeiras linhas da saída e quantas sobraram;
  `!comando` dentro da sessão passa pelo mesmo caminho, sem chamar o modelo.

## Glob

```
Glob(pattern, path?, limit?)
```

Suporta `**`, `*`, `?`, `{a,b}` e `[abc]`. Ignora `node_modules`, `.git`, `dist`,
`build`, `.venv`, `coverage` e afins. Resultados vêm ordenados por `mtime`.

## Grep

```
Grep(pattern, path?, glob?, case_insensitive?, context?, max_results?)
```

Regex JavaScript linha a linha, com `context` (0–5) e filtro `glob`. Pula binários e
arquivos acima de 1,5 MB. Saída no formato `caminho:linha: texto`.

## LS

```
LS(path?, depth?, limit?)
```

Árvore com `├─`/`└─`, tamanhos e limite de entradas. Não desce em `.git` ou
`node_modules`.

## WebFetch

```
WebFetch(url, prompt?)
```

Converte HTML em texto legível (remove script/style, decodifica entidades), aceita
JSON/texto, limita a 2 MB/60 KB úteis e recusa endereços locais/privados. Timeout de
30 s.

## TodoWrite

```
TodoWrite(todos: [{ content, status, activeForm? }])
```

Substitui o plano da sessão, que aparece como cartão e é salvo junto da sessão.
Recomendado para tarefas com 3+ passos.

## Task

```
Task(description, prompt, kind?: 'explore' | 'general', subagent_type?: string)
```

Roda um subagente com o mesmo loop e as mesmas ferramentas, mas com contexto
próprio: ele explora, edita se for `general` e devolve um relatório curto. `explore`
força o modo `plan` (somente leitura). Subagentes não aninham mais de dois níveis e
o número simultâneo é limitado por `agent.maxConcurrentSubagents`.

`subagent_type` escolhe um subagente definido em `.nexuscode/agents/*.md` ou
`~/.nexuscode/agents/*.md`; nesse caso o corpo do arquivo entra no system prompt e
`tools`/`model` do frontmatter limitam as ferramentas e trocam o modelo. Veja
[extending.md](extending.md).

## MCP

Servidores configurados em `mcpServers` são iniciados por stdio, recebem
`initialize` + `notifications/initialized` e expõem `tools/list`/`tools/call`.
As ferramentas entram no registry como `mcp__<servidor>__<tool>` e passam pelo
mesmo gate de permissão.

## Limites e segurança

- Todo caminho é resolvido contra o diretório da sessão; `~` é expandido.
- Edições fora do diretório aparecem com caminho absoluto no diálogo.
- Toda escrita/edit passa por backup em `~/.nexuscode/backups/<sessão>/`.
- `Bash` não é read-only por definição: em `ask` e `accept-edits` sempre pergunta.
