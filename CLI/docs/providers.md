# Provedores

NexusCode fala dois dialetos: a **Messages API** da Anthropic e **Chat Completions**
no formato OpenAI. Todo o resto (DeepSeek, OpenRouter, Ollama, endpoints próprios)
é o segundo dialeto com outra URL.

## Configuração rápida

```bash
nexuscode auth login                    # menu interativo
nexuscode auth status                   # mostra a origem de cada chave
nexuscode --provider deepseek           # troca só esta execução
```

Dentro da sessão: `/provider <id>` e `/model <nome>` trocam em tempo real.

## Ordem de resolução de credenciais

1. `NEXUSCODE_API_KEY` (vale para qualquer provedor)
2. a variável específica (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …)
3. `~/.nexuscode/auth.json` (gravado por `auth login`, modo `0600`)

Ollama não pede chave. Um arquivo `auth.json` nunca é enviado a lugar nenhum além do
provedor selecionado.

## Anthropic

```bash
export ANTHROPIC_API_KEY=sk-ant-...
nexuscode --model claude-sonnet-4-5
```

- Endpoint: `https://api.anthropic.com/v1/messages`
- Cabeçalhos: `x-api-key`, `anthropic-version: 2023-06-01`
- Suporta blocos de ferramenta nativos e `cache_control` (contagem de cache aparece em `/cost` quando o provedor reporta).

## OpenAI

```bash
export OPENAI_API_KEY=sk-...
nexuscode --provider openai --model gpt-5
```

Modelos de raciocínio (`o*`, `gpt-5*`) usam `max_completion_tokens` e ignoram
`temperature`; modelos clássicos usam `max_tokens`.

## DeepSeek

```bash
export DEEPSEEK_API_KEY=sk-...
nexuscode --provider deepseek --model deepseek-chat
```

`deepseek-reasoner` funciona; o raciocínio é recebido como `reasoning_content` e
mostrado só quando `ui.reasoning` está ligado.

## OpenRouter

```bash
export OPENROUTER_API_KEY=sk-or-...
nexuscode --provider openrouter --model anthropic/claude-sonnet-4.5
```

NexusCode envia `HTTP-Referer` e `X-Title` para identificar o cliente.

## Ollama (local)

```bash
ollama serve
ollama pull qwen3-coder
nexuscode --provider ollama --model qwen3-coder
```

Sem chave. O padrão é `http://localhost:11434/v1`. Modelos locais variam muito em
qualidade de *tool calling*; se o agente não chamar ferramentas, tente um modelo
maior ou um provedor remoto.

## Endpoint próprio (compatível com OpenAI)

```json
{
  "provider": "custom",
  "model": "meu-modelo",
  "providers": {
    "custom": {
      "baseURL": "https://gateway.interno/v1",
      "headers": { "x-tenant": "dev" }
    }
  }
}
```

A chave vem de `NEXUSCODE_API_KEY` ou de `auth login --provider custom`.

## Modelos e custo

`src/core/models.ts` guarda rótulo, janela de contexto e preço por milhão de tokens.
Desconhecidos continuam válidos: o `/cost` mostra `$0` e o contexto nominal é 128k.
O custo é **estimativa** — o provedor é a fonte da verdade.
