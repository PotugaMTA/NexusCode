# Changelog

## Unreleased

- Desktop: tema escuro neutro, campo de mensagem sem moldura nativa azul, ajustes recolhíveis e menu por conversa com exclusão confirmada.
- CLI: painel inicial em duas colunas, monograma compacto e prompt entre separadores logo abaixo de conversas curtas.

- Revisão: listas de ferramentas dos subagentes são aplicadas também na execução; nomes desconhecidos não liberam ferramentas.
- `/rewind` conta turnos corretamente e descarta checkpoints invalidados pela compactação.
- Comandos personalizados preservam `$1` literal nos argumentos; saída dos hooks é limitada também em erros e bloqueios.
- Desktop: plano atualizado somente após sucesso de TodoWrite, com rolagem para listas longas e teste de integração no CI.

### Correções

- **Edit/MultiEdit preservam o fim de linha do arquivo**: a busca e a aplicação
  acontecem em LF, mas o arquivo é reescrito com o CRLF original. Antes, editar
  uma linha de um arquivo CRLF reescrevia o arquivo inteiro (diff total); agora o
  diff mostra só a linha alterada. `old_string`/`new_string` com CRLF também
  funcionam.
- **Compaction não quebra mais pares de ferramenta**: o ponto de corte prefere
  uma mensagem de usuário com texto; sem ela, cai em qualquer posição que não
  seja um `tool_result` e, se não houver nenhuma, devolve 0 (“nada para
  compactar”) em vez de deixar um `tool_result` órfão do seu `tool_use`.
- **Bash informa o timeout que realmente aplicou**: o limite é normalizado antes
  de executar (mínimo 1 s, máximo 10 min) e a mensagem usa esse valor — um
  `timeout: 150` dizia “0s”. O stderr também entra no recorte da saída.
- **Dica de atalhos do prompt respeita a largura** do terminal em vez de quebrar
  a linha.
- Limpeza: imports e variáveis mortos removidos (`tsc --noUnusedLocals
  --noUnusedParameters` limpo) e a completion de shell passou a listar `login`,
  `logout` e as flags reais (`--quiet`, `--mock`, `--shell`, `--show`, …).

### Subagentes, rewind e Desktop

- **Subagentes por arquivo**: `.nexuscode/agents/*.md` e `~/.nexuscode/agents/*.md`
  definem `name`, `description`, `tools` e `model` opcionais, com o corpo como
  system prompt. O modelo os invoca com `Task(..., subagent_type)`; os embutidos
  `explore`/`general` continuam iguais e um nome desconhecido volta com a lista de
  agentes. Agente do projeto vence o do usuário.
- **`/rewind`**: cada turno guarda um checkpoint (salvo na sessão) com o índice da
  conversa antes do prompt. `/rewind` lista os pontos e `/rewind <n>` trunca o
  histórico de volta a antes daquele turno, recusando números inválidos ou quando
  não há nada a remover. Arquivos não são revertidos — isso continua em `/undo`.
- **Desktop**: painel de plano/TODO acima do composer, alimentado pelos eventos
  `TodoWrite` e pelo plano salvo ao abrir uma conversa; `sessions --show` passou a
  expor `todos`. A linha de status segue mostrando tokens, custo e duração.
- **Desktop**: `Desktop/smoke.ps1` inicia o executável em modo demonstração,
  confirma que a janela abriu e que o processo responde, e encerra apenas o PID
  que criou.
- **Desktop**: o painel de plano virou `PlanModel` (sem WPF) e ganhou prova
  determinística em `Desktop/test-plan.ps1`: um harness WPF abre uma sessão em
  disco com todos pelo caminho real, confere itens/glyphs/contador, aplica um
  evento `TodoWrite`, valida a linha de status (tokens/custo/duração) e confirma
  que “Nova conversa” limpa o painel. Remover a ligação sessão→painel ou
  evento→painel deixa o teste vermelho, o que foi verificado na prática.

### Extensões

- **Comandos próprios**: todo `.md` em `.nexuscode/commands/` (projeto) ou
  `~/.nexuscode/commands/` (usuário) vira um comando de barra, com frontmatter
  `description`/`argument-hint`, `$ARGUMENTS`/`$1`…`$9` e subpastas como
  namespace (`git/commit.md` → `/git:commit`). Aparecem em `/help` e na
  completion do Tab; o comando do projeto vence o do usuário.
- **Hooks** `PreToolUse`, `PostToolUse` e `UserPromptSubmit`: recebem JSON no
  stdin (e `NEXUSCODE_HOOK_EVENT`/`NEXUSCODE_HOOK_TOOL`), devolvem contexto ao
  modelo por stdout e bloqueiam a ação saindo com código `2`. Valem no interativo,
  em `-p` e nos subagentes; timeout de 60 s por hook.
- **Memória**: `/memory` lista os arquivos de instrução carregados e o tamanho de
  cada um, `/memory add <texto>` e `# texto` acrescentam uma linha ao
  `NEXUSCODE.md` do projeto. `~/.nexuscode/NEXUSCODE.md` passa a valer para todos
  os projetos e entra no fim do prompt, depois das instruções do projeto.

- Provedores: xAI/Grok, Together AI e Fireworks AI; configuração de URL, modelo e chave na CLI e no Desktop.
- CLI: `/provider` usa o modelo configurado para o destino; cancelar a entrada da chave não salva configurações.
- Segurança: HTTPS fora do loopback, bloqueio de redirecionamentos nas APIs, ocultação de chaves em erros e gravação atômica de credenciais. `NEXUSCODE_API_KEY` agora se aplica somente ao provedor `custom`.

- MCP: chamadas pendentes falham na hora quando o servidor encerra ou o processo morre, em vez de esperar 20 s; escrever num servidor morto não derruba mais a sessão.
- MCP: o `clientInfo` reporta a versão real da CLI (era `1.1.0`) e o cliente ganhou testes com um servidor stdio simulado.

- Retomada de sessões valida mensagens e metadados; sessões inválidas são ignoradas sem apagar o arquivo original, e metadados opcionais ausentes recebem valores padrão.
- A CLI informa um erro ao receber um modo de permissão desconhecido, em vez de ignorar o argumento.
- `Read` informa o fim do arquivo sem repetir a última linha e recusa parâmetros de paginação inválidos.

- Regras permanentes de shell não liberam comandos compostos, expansões ou redirecionamentos sem aprovação individual.
- Permissões de arquivos verificam caminhos reais de links/junctions e ancestrais de arquivos novos, mantendo bloqueios do caminho informado.
- Atualização de `esbuild` para 0.28.2 elimina o alerta conhecido do servidor de desenvolvimento.

- `Write`, `Edit` e `MultiEdit` recusam leituras incompletas antes de modificar arquivos, evitando perda do conteúdo além do limite de leitura.
- `Write` preserva arquivos binários e arquivos cuja leitura falhou; somente `ENOENT` é tratado como arquivo novo.
- Backups não sobrescrevem versões em edições rápidas ou arquivos de mesmo nome; `/undo` mantém a ordem mesmo se o relógio recuar.
- Registros de backup inválidos são ignorados e novos backups usam permissões `0600` em POSIX.

- WebFetch valida DNS na conexão e cada redirecionamento; bloqueia endereços privados/reservados e credenciais na URL.
- Respostas são limitadas durante a leitura; HTML com entidades numéricas inválidas não interrompe a extração.
- Testes de regressão de rede, instalação offline do pacote e documentação de contribuição/segurança.
- Instruções de instalação apontam para o repositório real, sem presumir publicação no npm.

## 1.2.0 — 2026-11-15

### CLI

- `!comando` roda no shell do projeto sem chamar o modelo, passando pelo mesmo
  gate de permissões (`y`/`a`/`n`) e mostrando status, tempo e saída.
- O cartão de `Bash` agora mostra as primeiras 8 linhas da saída e quantas ficaram
  de fora. Antes só apareciam `exit 0` e a duração — o stdout era invisível.
- Setas com modificador: `Ctrl+←`/`Ctrl+→` e `Alt+B`/`Alt+F` movem por palavra.
  Essas sequências (`ESC[1;5D`) antes eram digitadas literalmente no prompt.
- Qualquer sequência CSI desconhecida (mouse, PageUp, F1…) é consumida em vez de
  virar texto.

### Editor

- O bloco de entrada passou a medir **colunas de terminal**, não unidades de
  código: emoji e caracteres largos não quebram mais o frame e o caret fica na
  coluna certa.

### Desempenho

- O snapshot do projeto (leitura de diretório, arquivos de memória, marcadores) é
  cacheado por 5 s. Medido: ~1,4 ms por chamada → abaixo do limite de medição,
  o que importa porque ele era refeito a cada turno **e a cada subagente**.

## 1.1.1 — 2026-11-15

### Correções

- O editor de linha não apaga mais o que está acima do prompt. O redraw sempre
  subia `linhas - 1`, assumindo que o cursor estava na última linha; com texto
  quebrado em várias linhas e o cursor no começo (Ctrl+A, Home, setas), ele subia
  uma linha a mais e o `ESC[0J` comia a statusline e as mensagens anteriores.
- Linhas do bloco de entrada são separadas por `CRLF`, para que uma linha que
  ocupa a largura toda não comece a próxima na margem direita.
- A coluna do cursor em linhas de continuação agora usa o recuo real (2), não a
  largura do prompt.
- `nexuscode doctor` não marca mais como problema um modelo servido por runtime
  local (Ollama, LM Studio, llama.cpp, vLLM), que não está no registry.
- `tools/screenshot/tty_test.py` imprime em UTF-8 no Windows (antes morria no
  cp1252 ao mostrar o banner).

## 1.1.0 — 2026-11-15

Subagentes, paralelismo e provedores locais.

### Agente

- `Task` delega exploração e trabalho independente para um subagente com contexto
  próprio; `explore` roda em modo somente leitura e o aninhamento para em dois níveis.
- Ferramentas `readOnly` independentes rodam em paralelo (`agent.parallel`,
  `agent.maxConcurrency`); escritas e `Bash` seguem em série.
- `agent.subagentMaxTurns` e `agent.maxConcurrentSubagents` limitam o custo.

### Provedores

- Onboarding local-first: Ollama, LM Studio, llama.cpp e vLLM sem chave, com
  detecção automática das portas.
- `nexuscode providers`, `nexuscode local` e `nexuscode models --remote` mostram o
  que responde agora.
- Tier grátis no onboarding: Groq, Gemini, Mistral, Cerebras e OpenRouter `:free`.

### CLI

- Completion de shell para bash, zsh e fish (`nexuscode completion install`).
- Opções desconhecidas falham com mensagem clara em vez de serem ignoradas.
- `nexuscode config get/set` lê a chave no argumento certo — antes reportava o
  subcomando como chave, e `config set` nunca aplicava nada.
- `--provider` e `models --provider` validam o id contra o registry.
- `--quiet` suprime o banner; `doctor --no-network` pula o teste de rede.

## 1.0.0 — 2026-11-14

Primeira versão pública.

### CLI e interface

- Sessão interativa com editor de linha próprio: histórico, tab completion de
  comandos e caminhos, bracketed paste, multi-linha com `Ctrl+J`, `Esc` para
  interromper, `Ctrl+C` duas vezes para sair.
- Tela de boas-vindas com logo rasterizado em half blocks truecolor, dicas e
  sessões recentes; layout compacto em terminais baixos.
- Transcript com cartões de diff, saída de Bash resumida, plano (`TodoWrite`) e
  statusline com modelo, diretório, branch, tokens e custo.
- Paletas `nexus` (padrão), `ember`, `ocean` e `mono`; fallback 256/16 cores e
  modo sem cor.

### Agente

- Loop de turnos com streaming, retry em 429/5xx, cancelamento por `Esc`/`Ctrl+C`
  e limite de turnos configurável.
- Compactação automática de contexto (82%) e manual (`/compact`), com ponto de
  corte que preserva pares `tool_use`/`tool_result`.

### Ferramentas

- `Read`, `Write`, `Edit`, `MultiEdit`, `Bash`, `Glob`, `Grep`, `LS`, `WebFetch`,
  `TodoWrite`.
- Backups por sessão e `/undo`.
- Motor de permissões com 4 modos, regras `allow`/`deny` e detecção de comandos
  perigosos.

### Provedores

- Anthropic Messages API, OpenAI Chat Completions, DeepSeek, OpenRouter, Ollama e
  endpoints próprios.
- Credenciais em `~/.nexuscode/auth.json` (`0600`), variáveis de ambiente ou
  onboarding no primeiro uso.

### Integrações e operação

- Cliente MCP por stdio com `tools/list`/`tools/call`.
- Modo não interativo `-p` com `text`, `json` e `stream-json`.
- Sessões persistidas, `/resume`, `/export`, `/cost`, `/doctor`, `/init`.
- Logo e banner gerados por script (`npm run brand`); screenshots do README
  renderizados a partir do ANSI real (`npm run screenshot`).
