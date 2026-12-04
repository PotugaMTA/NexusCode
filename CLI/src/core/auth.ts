/** Credential storage: env vars first, then ~/.nexuscode/auth.json (0600). */
import { chmodSync, existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { validateProviderURL } from './provider-url.ts';
import { paths, ensureState } from './paths.ts';

export interface Credential {
  apiKey: string;
  baseURL?: string;
  addedAt: string;
  source: 'env' | 'file';
}

interface AuthFile {
  version: 1;
  providers: Record<string, { apiKey: string; baseURL?: string; addedAt: string }>;
}

const ENV_KEYS: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  mistral: 'MISTRAL_API_KEY',
  cerebras: 'CEREBRAS_API_KEY',
  xai: 'XAI_API_KEY',
  together: 'TOGETHER_API_KEY',
  fireworks: 'FIREWORKS_API_KEY',
  lmstudio: 'LMSTUDIO_API_KEY',
  llamacpp: 'LLAMACPP_API_KEY',
  vllm: 'VLLM_API_KEY',
  custom: 'NEXUSCODE_API_KEY',
  ollama: 'OLLAMA_API_KEY',
};

export function envKeyFor(provider: string): string | undefined {
  return ENV_KEYS[provider];
}

export function readAuth(): AuthFile {
  const file = paths.auth();
  if (!existsSync(file)) return { version: 1, providers: {} };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<AuthFile>;
    if (!raw || typeof raw.providers !== 'object' || raw.providers === null || Array.isArray(raw.providers)) throw new Error();
    const providers: AuthFile['providers'] = Object.create(null);
    for (const [id, value] of Object.entries(raw.providers)) {
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(id) || ['constructor', 'prototype'].includes(id) ||
          !value || typeof value.apiKey !== 'string' || typeof value.addedAt !== 'string' ||
          (value.baseURL !== undefined && typeof value.baseURL !== 'string')) throw new Error();
      providers[id] = value;
    }
    return { version: 1, providers };
  } catch {
    throw new Error('Invalid auth.json. Repair or restore the credentials file before saving changes.');
  }
}

function writeAuth(auth: AuthFile): void {
  ensureState();
  const pending = `${paths.auth()}.${randomUUID()}.tmp`;
  try {
    writeFileSync(pending, `${JSON.stringify(auth, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(pending, paths.auth());
  } finally { if (existsSync(pending)) unlinkSync(pending); }
  try {
    chmodSync(paths.auth(), 0o600);
  } catch {
    /* Windows ACLs: best effort */
  }
}

export function credentialFor(provider: string): Credential | null {
  const envName = ENV_KEYS[provider];
  if (envName && process.env[envName]) {
    return { apiKey: process.env[envName]!, source: 'env', addedAt: new Date().toISOString() };
  }
  const stored = readAuth().providers[provider];
  if (stored?.apiKey) {
    return { apiKey: stored.apiKey, baseURL: stored.baseURL, source: 'file', addedAt: stored.addedAt };
  }
  return null;
}

export function saveCredential(provider: string, apiKey: string, baseURL?: string): void {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(provider) || ['constructor', 'prototype'].includes(provider)) throw new Error('Invalid provider ID.');
  if (typeof apiKey !== 'string' || !apiKey.trim() || apiKey.length > 8192 || /[\x00-\x20\x7f]/.test(apiKey)) throw new Error('Invalid API key.');
  if (baseURL) baseURL = validateProviderURL(baseURL);
  const auth = readAuth();
  auth.providers[provider] = {
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    addedAt: new Date().toISOString(),
  };
  writeAuth(auth);
}

export function removeCredential(provider: string): boolean {
  const auth = readAuth();
  if (!auth.providers[provider]) return false;
  delete auth.providers[provider];
  writeAuth(auth);
  return true;
}

export function maskKey(key: string): string {
  if (key.length <= 10) return `${key.slice(0, 2)}…${key.slice(-2)}`;
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

/** Providers that do not need a key at all (local runtimes). */
export function isKeyless(provider: string): boolean {
  return KEYLESS.has(provider);
}

const KEYLESS = new Set(['ollama', 'lmstudio', 'llamacpp', 'vllm', 'nexuslocal', 'mock']);
