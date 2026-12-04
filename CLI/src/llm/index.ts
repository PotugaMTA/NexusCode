/** Provider factory: one place that knows every backend and its defaults. */
import type { Config } from '../core/config.ts';
import { AnthropicProvider } from './anthropic.ts';
import { MockProvider, type MockTurn } from './mock.ts';
import { OpenAiProvider } from './openai.ts';
import { ProviderError, type LlmProvider } from './types.ts';

export interface ProviderSetup {
  id: string;
  apiKey?: string;
  baseURL?: string;
  headers?: Record<string, string>;
  mockTurns?: MockTurn[];
  mockDelayMs?: number;
}

export type ProviderGroup = 'local' | 'free' | 'paid' | 'custom';

export interface ProviderPreset {
  id: string;
  label: string;
  blurb: string;
  group: ProviderGroup;
  /** Runs on this machine: no key, no network, no cost. */
  local?: boolean;
  /** Has a free tier (rate-limited) with a signup key. */
  free?: boolean;
  /** Where to get a key. */
  keyUrl?: string;
}

/**
 * Every backend NexusCode knows about, ordered by how free it is:
 * local first, then free tiers, then paid APIs, then bring-your-own.
 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'ollama',
    label: 'Ollama',
    blurb: 'local · roda modelos na sua máquina',
    group: 'local',
    local: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    blurb: 'local · servidor em localhost:1234',
    group: 'local',
    local: true,
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp',
    blurb: 'local · servidor em localhost:8080',
    group: 'local',
    local: true,
  },
  {
    id: 'vllm',
    label: 'vLLM',
    blurb: 'local · servidor em localhost:8000',
    group: 'local',
    local: true,
  },
  {
    id: 'nexuslocal',
    label: 'Nexus Local',
    blurb: 'local · modelo de Python treinado no seu PC',
    group: 'local',
    local: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    blurb: 'grátis · Llama/Kimi com inferência muito rápida',
    group: 'free',
    free: true,
    keyUrl: 'console.groq.com/keys',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    blurb: 'grátis · cota generosa no 2.5 Flash',
    group: 'free',
    free: true,
    keyUrl: 'aistudio.google.com/apikey',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    blurb: 'grátis · tier Experiment (Devstral/Codestral)',
    group: 'free',
    free: true,
    keyUrl: 'console.mistral.ai/api-keys',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    blurb: 'grátis · Llama e Qwen3 Coder',
    group: 'free',
    free: true,
    keyUrl: 'cloud.cerebras.ai',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    blurb: 'grátis com modelos ":free" · pago nos demais',
    group: 'free',
    free: true,
    keyUrl: 'openrouter.ai/keys',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    blurb: 'pago · Claude, referência em código',
    group: 'paid',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    blurb: 'pago · GPT-5 / GPT-4.1',
    group: 'paid',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    blurb: 'pago e barato · V3 / R1',
    group: 'paid',
    keyUrl: 'platform.deepseek.com',
  },
  { id: 'xai', label: 'xAI / Grok', blurb: 'API de modelos Grok', group: 'paid', keyUrl: 'console.x.ai' },
  { id: 'together', label: 'Together AI', blurb: 'modelos abertos por API', group: 'paid', keyUrl: 'api.together.ai' },
  { id: 'fireworks', label: 'Fireworks AI', blurb: 'inferência de modelos por API', group: 'paid', keyUrl: 'fireworks.ai' },
  {
    id: 'custom',
    label: 'Endpoint próprio',
    blurb: 'qualquer URL compatível com OpenAI',
    group: 'custom',
  },
];

export const PROVIDER_LABELS: Record<string, string> = Object.fromEntries([
  ...PROVIDER_PRESETS.map((preset) => [preset.id, preset.label]),
  ['mock', 'Mock'],
]);

export const PROVIDER_BASE_URLS: Record<string, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  mistral: 'https://api.mistral.ai/v1',
  cerebras: 'https://api.cerebras.ai/v1',
  xai: 'https://api.x.ai/v1',
  together: 'https://api.together.ai/v1',
  fireworks: 'https://api.fireworks.ai/inference/v1',
  ollama: 'http://localhost:11434/v1',
  nexuslocal: 'http://127.0.0.1:8765/v1',
  lmstudio: 'http://localhost:1234/v1',
  llamacpp: 'http://localhost:8080/v1',
  vllm: 'http://localhost:8000/v1',
};

/** Providers that speak the OpenAI chat-completions dialect. */
const OPENAI_STYLE = new Set([
  'openai', 'deepseek', 'openrouter', 'groq', 'gemini', 'mistral', 'cerebras', 'xai', 'together', 'fireworks',
  'ollama', 'lmstudio', 'llamacpp', 'vllm', 'nexuslocal', 'custom',
]);

const KEYLESS = new Set(['ollama', 'lmstudio', 'llamacpp', 'vllm', 'nexuslocal']);

export function providerLabel(id: string): string {
  return PROVIDER_LABELS[id] ?? id;
}

export function providerPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

export function isLocalProvider(id: string): boolean {
  return KEYLESS.has(id);
}

export function resolveBaseURL(id: string, config?: Config): string {
  const configured = config?.providers?.[id]?.baseURL;
  if (configured) return configured;
  if (id === 'custom') throw new ProviderError('Custom provider requires providers.custom.baseURL in config.');
  return PROVIDER_BASE_URLS[id] ?? PROVIDER_BASE_URLS.openai!;
}

export function createProvider(setup: ProviderSetup, config?: Config): LlmProvider {
  const id = setup.id;
  if (id === 'mock') {
    return new MockProvider({
      turns: setup.mockTurns ?? [],
      delayMs: setup.mockDelayMs ?? 0,
    });
  }
  const baseURL = setup.baseURL ?? resolveBaseURL(id, config);
  const headers: Record<string, string> = {
    ...(config?.providers?.[id]?.headers ?? {}),
    ...(setup.headers ?? {}),
  };
  if (id === 'openrouter') {
    headers['http-referer'] ??= 'https://github.com/PotugaMTA/NexusCode';
    headers['x-title'] ??= 'NexusCode';
  }

  if (id === 'anthropic') {
    if (!setup.apiKey) throw missingKey(id);
    return new AnthropicProvider({ apiKey: setup.apiKey, baseURL, headers });
  }
  if (OPENAI_STYLE.has(id)) {
    const key = id === 'nexuslocal' ? 'local' : setup.apiKey || (KEYLESS.has(id) ? 'local' : '');
    if (!key) throw missingKey(id);
    return new OpenAiProvider({
      apiKey: key,
      baseURL,
      headers,
      id,
      label: providerLabel(id),
    });
  }
  throw new ProviderError(
    `Unknown provider "${id}". Known providers: ${Object.keys(PROVIDER_LABELS).join(', ')}`,
  );
}

function missingKey(id: string): ProviderError {
  const preset = providerPreset(id);
  const hint = preset?.keyUrl ? `\n  Get a key at https://${preset.keyUrl}` : '';
  return new ProviderError(
    `No API key for ${providerLabel(id)}.${hint}\n  Run \`nexuscode auth login\`.`,
  );
}

/** Providers known to the onboarding flow, in display order. */
export const ONBOARDING_PROVIDERS = PROVIDER_PRESETS.map((preset) => preset.id);
