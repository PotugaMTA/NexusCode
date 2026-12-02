/**
 * Model registry: labels, context windows and (approximate) prices.
 * Anything not listed still works — resolution falls back to sensible
 * defaults so custom endpoints and new models are never blocked.
 */

export interface ModelInfo {
  id: string;
  label: string;
  provider: string;
  /** Context window in tokens. */
  contextWindow: number;
  maxOutput: number;
  /** USD per million tokens. */
  inputPrice: number;
  outputPrice: number;
  aliases?: string[];
  reasoning?: boolean;
  /** Has a usable free tier (rate-limited) with this provider. */
  freeTier?: boolean;
  /** Runs on this machine; no key and no network. */
  local?: boolean;
}

export const MODELS: ModelInfo[] = [
  {
    id: 'nexus-python-v1',
    provider: 'nexuslocal',
    label: 'Nexus Python',
    contextWindow: 1024,
    maxOutput: 256,
    inputPrice: 0,
    outputPrice: 0,
    local: true,
  },
  // Anthropic
  {
    id: 'claude-opus-4-5',
    label: 'Opus 4.5',
    provider: 'anthropic',
    contextWindow: 200_000,
    maxOutput: 32_000,
    inputPrice: 15,
    outputPrice: 75,
    aliases: ['opus', 'opus-4.5', 'claude-opus-4.5'],
  },
  {
    id: 'claude-sonnet-4-5',
    label: 'Sonnet 4.5',
    provider: 'anthropic',
    contextWindow: 200_000,
    maxOutput: 32_000,
    inputPrice: 3,
    outputPrice: 15,
    aliases: ['sonnet', 'sonnet-4.5', 'claude-sonnet-4.5'],
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Haiku 4.5',
    provider: 'anthropic',
    contextWindow: 200_000,
    maxOutput: 16_000,
    inputPrice: 1,
    outputPrice: 5,
    aliases: ['haiku', 'haiku-4.5'],
  },
  // OpenAI
  {
    id: 'gpt-5',
    label: 'GPT-5',
    provider: 'openai',
    contextWindow: 400_000,
    maxOutput: 32_000,
    inputPrice: 1.25,
    outputPrice: 10,
    aliases: ['gpt5'],
    reasoning: true,
  },
  {
    id: 'gpt-5-mini',
    label: 'GPT-5 mini',
    provider: 'openai',
    contextWindow: 400_000,
    maxOutput: 32_000,
    inputPrice: 0.25,
    outputPrice: 2,
    aliases: ['gpt5-mini'],
    reasoning: true,
  },
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1',
    provider: 'openai',
    contextWindow: 1_000_000,
    maxOutput: 32_000,
    inputPrice: 2,
    outputPrice: 8,
  },
  {
    id: 'o4-mini',
    label: 'o4-mini',
    provider: 'openai',
    contextWindow: 200_000,
    maxOutput: 100_000,
    inputPrice: 1.1,
    outputPrice: 4.4,
    reasoning: true,
  },
  // DeepSeek
  {
    id: 'deepseek-chat',
    label: 'DeepSeek Chat',
    provider: 'deepseek',
    contextWindow: 128_000,
    maxOutput: 8_192,
    inputPrice: 0.27,
    outputPrice: 1.1,
  },
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek Reasoner',
    provider: 'deepseek',
    contextWindow: 128_000,
    maxOutput: 8_192,
    inputPrice: 0.55,
    outputPrice: 2.19,
    reasoning: true,
  },
  // Local
  {
    id: 'qwen3-coder',
    label: 'Qwen3 Coder (Ollama)',
    provider: 'ollama',
    contextWindow: 128_000,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    local: true,
  },
  // Groq — free tier, very fast
  {
    id: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B (Groq)',
    provider: 'groq',
    contextWindow: 131_072,
    maxOutput: 32_768,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
    aliases: ['llama-70b', 'llama3.3'],
  },
  {
    id: 'llama-3.1-8b-instant',
    label: 'Llama 3.1 8B instant (Groq)',
    provider: 'groq',
    contextWindow: 131_072,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
  },
  {
    id: 'qwen/qwen3-32b',
    label: 'Qwen3 32B (Groq)',
    provider: 'groq',
    contextWindow: 131_072,
    maxOutput: 16_384,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
  },
  {
    id: 'moonshotai/kimi-k2-instruct',
    label: 'Kimi K2 (Groq)',
    provider: 'groq',
    contextWindow: 131_072,
    maxOutput: 16_384,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
  },
  // Google Gemini — free tier via the OpenAI-compatible endpoint
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    inputPrice: 0.3,
    outputPrice: 2.5,
    freeTier: true,
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    inputPrice: 1.25,
    outputPrice: 10,
    freeTier: true,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash Lite',
    provider: 'gemini',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    inputPrice: 0.1,
    outputPrice: 0.4,
    freeTier: true,
  },
  // Mistral — free "Experiment" tier
  {
    id: 'devstral-small-latest',
    label: 'Devstral Small (Mistral)',
    provider: 'mistral',
    contextWindow: 131_072,
    maxOutput: 16_384,
    inputPrice: 0.1,
    outputPrice: 0.3,
    freeTier: true,
  },
  {
    id: 'codestral-latest',
    label: 'Codestral (Mistral)',
    provider: 'mistral',
    contextWindow: 262_144,
    maxOutput: 16_384,
    inputPrice: 0.3,
    outputPrice: 0.9,
    freeTier: true,
  },
  {
    id: 'mistral-large-latest',
    label: 'Mistral Large',
    provider: 'mistral',
    contextWindow: 131_072,
    maxOutput: 16_384,
    inputPrice: 2,
    outputPrice: 6,
  },
  // Cerebras — free tier
  {
    id: 'llama-3.3-70b',
    label: 'Llama 3.3 70B (Cerebras)',
    provider: 'cerebras',
    contextWindow: 131_072,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
  },
  {
    id: 'qwen-3-coder-480b',
    label: 'Qwen3 Coder 480B (Cerebras)',
    provider: 'cerebras',
    contextWindow: 131_072,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
  },
  // OpenRouter — free models
  {
    id: 'qwen/qwen3-coder:free',
    label: 'Qwen3 Coder (free)',
    provider: 'openrouter',
    contextWindow: 262_144,
    maxOutput: 32_768,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
  },
  {
    id: 'deepseek/deepseek-r1:free',
    label: 'DeepSeek R1 (free)',
    provider: 'openrouter',
    contextWindow: 163_840,
    maxOutput: 16_384,
    inputPrice: 0,
    outputPrice: 0,
    freeTier: true,
    reasoning: true,
  },
  // Local runtimes (model id comes from the server's /models list)
  {
    id: 'local-model',
    label: 'Local model (LM Studio)',
    provider: 'lmstudio',
    contextWindow: 131_072,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    local: true,
  },
  {
    id: 'local-model',
    label: 'Local model (llama.cpp)',
    provider: 'llamacpp',
    contextWindow: 131_072,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    local: true,
  },
  {
    id: 'local-model',
    label: 'Local model (vLLM)',
    provider: 'vllm',
    contextWindow: 131_072,
    maxOutput: 8_192,
    inputPrice: 0,
    outputPrice: 0,
    local: true,
  },
];

export interface ResolvedModel {
  id: string;
  label: string;
  provider: string;
  info: ModelInfo | null;
  contextWindow: number;
  maxOutput: number;
}

export function modelsFor(provider: string): ModelInfo[] {
  return MODELS.filter((m) => m.provider === provider);
}

export function findModel(provider: string, name: string): ModelInfo | undefined {
  const key = name.toLowerCase();
  return MODELS.find(
    (m) =>
      m.provider === provider &&
      (m.id.toLowerCase() === key || m.aliases?.some((a) => a.toLowerCase() === key) || m.label.toLowerCase() === key),
  );
}

export function resolveModel(provider: string, name: string): ResolvedModel {
  const known = findModel(provider, name) ?? MODELS.find((m) => m.id.toLowerCase() === name.toLowerCase());
  if (known) {
    return {
      id: known.id === name ? known.id : known.id,
      label: known.label,
      provider: known.provider,
      info: known,
      contextWindow: known.contextWindow,
      maxOutput: known.maxOutput,
    };
  }
  return {
    id: name,
    label: name,
    provider,
    info: null,
    contextWindow: 128_000,
    maxOutput: 8_192,
  };
}

export function modelLabel(provider: string, name: string): string {
  const resolved = resolveModel(provider, name);
  return resolved.info ? `${resolved.label}` : name;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** Approximate cost in USD. Cache reads are 0.1x input; writes 1.25x. */
export function estimateCost(provider: string, model: string, usage: Usage): number {
  const info = resolveModel(provider, model).info;
  if (!info) return 0;
  const input = (usage.inputTokens / 1_000_000) * info.inputPrice;
  const output = (usage.outputTokens / 1_000_000) * info.outputPrice;
  const cacheRead = ((usage.cacheReadTokens ?? 0) / 1_000_000) * info.inputPrice * 0.1;
  const cacheWrite = ((usage.cacheWriteTokens ?? 0) / 1_000_000) * info.inputPrice * 1.25;
  return input + output + cacheRead + cacheWrite;
}

/** Rough token estimate used for context meters and compaction triggers. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6);
}

export function formatCost(usd: number): string {
  if (usd === 0) return '$0';
  if (usd < 0.001) return `<$0.001`;
  if (usd < 0.1) return `$${usd.toFixed(3)}`;
  if (usd < 10) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(1)}`;
}
