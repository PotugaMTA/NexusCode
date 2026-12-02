/**
 * Local runtime discovery: find Ollama, LM Studio, llama.cpp or vLLM already
 * running on this machine, and list the models they serve.
 */
import { PROVIDER_BASE_URLS } from '../llm/index.ts';

export interface LocalRuntime {
  id: 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm' | 'nexuslocal';
  label: string;
  baseURL: string;
  models: string[];
  available: boolean;
  error?: string;
}

interface RuntimeSpec {
  id: LocalRuntime['id'];
  label: string;
  baseURL: string;
  /** Path that lists models, relative to the base URL. */
  modelsPath: string;
  /** Where the model ids live in the JSON response. */
  kind: 'ollama' | 'openai';
}

export const LOCAL_RUNTIMES: RuntimeSpec[] = [
  {
    id: 'ollama',
    label: 'Ollama',
    baseURL: 'http://localhost:11434',
    modelsPath: '',
    kind: 'ollama',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    baseURL: 'http://localhost:1234',
    modelsPath: '/v1/models',
    kind: 'openai',
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp',
    baseURL: 'http://localhost:8080',
    modelsPath: '/v1/models',
    kind: 'openai',
  },
  {
    id: 'vllm',
    label: 'vLLM',
    baseURL: 'http://localhost:8000',
    modelsPath: '/v1/models',
    kind: 'openai',
  },
  {
    id: 'nexuslocal',
    label: 'Nexus Local',
    baseURL: 'http://127.0.0.1:8765',
    modelsPath: '/v1/models',
    kind: 'openai',
  },
];

export function localRuntimeFor(providerId: string): LocalRuntime | null {
  const spec = LOCAL_RUNTIMES.find((runtime) => runtime.id === providerId);
  if (!spec) return null;
  return {
    id: spec.id,
    label: spec.label,
    baseURL: PROVIDER_BASE_URLS[providerId] ?? `${spec.baseURL}/v1`,
    models: [],
    available: false,
  };
}

export async function probeLocalRuntime(
  runtime: RuntimeSpec,
  timeoutMs = 900,
  originOverride?: string,
): Promise<LocalRuntime> {
  const origin = originOverride ?? runtime.baseURL;
  const baseURL = originOverride ? `${origin}${runtime.kind === 'ollama' ? '' : '/v1'}` : (PROVIDER_BASE_URLS[runtime.id] ?? `${runtime.baseURL}/v1`);
  const url =
    runtime.kind === 'ollama'
      ? `${origin}/api/tags`
      : `${origin}${runtime.modelsPath}`;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = (await response.json()) as any;
    const models: string[] =
      runtime.kind === 'ollama'
        ? (payload.models ?? []).map((model: any) => String(model.name ?? model.model ?? '')).filter(Boolean)
        : (payload.data ?? []).map((model: any) => String(model.id ?? '')).filter(Boolean);
    return { id: runtime.id, label: runtime.label, baseURL, models, available: true };
  } catch (error) {
    return {
      id: runtime.id,
      label: runtime.label,
      baseURL,
      models: [],
      available: false,
      error: (error as Error).message,
    };
  }
}

/** Probe every known local runtime in parallel. */
export async function probeLocalRuntimes(timeoutMs = 900): Promise<LocalRuntime[]> {
  return Promise.all(LOCAL_RUNTIMES.map((runtime) => probeLocalRuntime(runtime, timeoutMs)));
}

/** A short setup hint when nothing local is running. */
export function localSetupHint(): string[] {
  return [
    'Nenhum runtime local respondeu. Para rodar offline:',
    '  Ollama     → instale em ollama.com e rode `ollama pull qwen3-coder`',
    '  LM Studio  → baixe em lmstudio.ai, carregue um modelo e inicie o servidor (porta 1234)',
    '  llama.cpp  → `llama-server -m modelo.gguf --port 8080`',
    '  vLLM       → `vllm serve <modelo>` (porta 8000)',
    '  Nexus Local → abra Iniciar Nexus.cmd na pasta LLM (porta 8765)',
  ];
}
