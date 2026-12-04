/**
 * Configuration: one JSON file, deep-merged over defaults, with environment
 * overrides. Everything the CLI exposes is reachable from here.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_THEME, THEMES, type ThemeName } from '../ui/theme.ts';
import { paths, ensureState } from './paths.ts';

export type PermissionMode = 'ask' | 'accept-edits' | 'plan' | 'yolo';

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
}

export interface ProviderConfig {
  model?: string;
  baseURL?: string;
  apiKeyEnv?: string;
  headers?: Record<string, string>;
}

/** One shell command run around tool calls or prompts. */
export interface HookMatcher {
  /** Regular expression over the tool name. Empty or `*` matches every tool. */
  matcher?: string;
  command: string;
}

export interface HookConfig {
  PreToolUse?: HookMatcher[];
  PostToolUse?: HookMatcher[];
  UserPromptSubmit?: HookMatcher[];
}

export interface Config {
  version: 1;
  provider: string;
  model: string;
  smallModel?: string;
  theme: ThemeName;
  permissions: {
    mode: PermissionMode;
    allow: string[];
    deny: string[];
  };
  agent: {
    maxTurns: number;
    temperature: number | null;
    maxTokens: number;
    streaming: boolean;
    /** Run independent read-only tools and explore subagents concurrently. */
    parallel: boolean;
    /** Max tool calls in flight at once. */
    maxConcurrency: number;
    /** Turn budget for each subagent. */
    subagentMaxTurns: number;
    /** Subagents allowed to run at the same time. */
    maxConcurrentSubagents: number;
  };
  context: {
    autoCompact: boolean;
    /** Compact when estimated usage crosses this fraction of the window. */
    compactAt: number;
    keepRecentMessages: number;
  };
  ui: {
    logo: boolean;
    tips: boolean;
    statusline: boolean;
    reasoning: boolean;
    markdown: boolean;
    animations: boolean;
  };
  shell?: string;
  /** Lifecycle hooks; see docs/extending.md. They run with your permissions. */
  hooks?: HookConfig;
  mcpServers: Record<string, McpServerConfig>;
  providers: Record<string, ProviderConfig>;
  telemetry: false;
}

export const DEFAULT_CONFIG: Config = {
  version: 1,
  provider: 'anthropic',
  model: 'claude-sonnet-4-5',
  theme: DEFAULT_THEME,
  permissions: {
    mode: 'ask',
    allow: [],
    deny: [],
  },
  agent: {
    maxTurns: 40,
    temperature: null,
    maxTokens: 8192,
    streaming: true,
    parallel: true,
    maxConcurrency: 4,
    subagentMaxTurns: 16,
    maxConcurrentSubagents: 3,
  },
  context: {
    autoCompact: true,
    compactAt: 0.82,
    keepRecentMessages: 6,
  },
  ui: {
    logo: true,
    tips: true,
    statusline: true,
    reasoning: false,
    markdown: true,
    animations: true,
  },
  hooks: {},
  mcpServers: {},
  providers: {},
  telemetry: false,
};

export type LoadedConfig = {
  config: Config;
  path: string;
  /** True when no config file existed and defaults were used. */
  fresh: boolean;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) {
    return (patch === undefined ? base : (patch as T));
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = out[key];
    out[key] = isObject(current) && isObject(value) ? deepMerge(current, value) : value;
  }
  return out as T;
}

function envNumber(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/** Environment overrides that win over the file. */
export function applyEnv(config: Config): Config {
  const next: Config = {
    ...config,
    permissions: { ...config.permissions },
    agent: { ...config.agent },
    context: { ...config.context },
    ui: { ...config.ui },
  };
  const provider = process.env.NEXUSCODE_PROVIDER;
  if (provider) next.provider = provider;
  const model = process.env.NEXUSCODE_MODEL;
  if (model) next.model = model;
  const theme = process.env.NEXUSCODE_THEME as ThemeName | undefined;
  if (theme && theme in THEMES) next.theme = theme;
  const mode = process.env.NEXUSCODE_PERMISSION_MODE as PermissionMode | undefined;
  if (mode && ['ask', 'accept-edits', 'plan', 'yolo'].includes(mode)) next.permissions.mode = mode;
  const maxTurns = envNumber('NEXUSCODE_MAX_TURNS');
  if (maxTurns) next.agent.maxTurns = maxTurns;
  const shell = process.env.NEXUSCODE_SHELL;
  if (shell) next.shell = shell;
  const baseURL = process.env.NEXUSCODE_BASE_URL;
  if (baseURL) {
    next.providers = {
      ...next.providers,
      [next.provider]: { ...(next.providers[next.provider] ?? {}), baseURL },
    };
  }
  return next;
}

export function loadConfig(): LoadedConfig {
  const file = paths.config();
  const fresh = !existsSync(file);
  let raw: unknown = {};
  if (!fresh) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(
        `Could not parse ${file}: ${(error as Error).message}\nFix the JSON or delete the file to start fresh.`,
      );
    }
  }
  const merged = applyEnv(deepMerge(DEFAULT_CONFIG, raw));
  merged.version = 1;
  if (!(merged.theme in THEMES)) merged.theme = DEFAULT_THEME;
  return { config: merged, path: file, fresh };
}

export function saveConfig(config: Config): void {
  ensureState();
  writeFileSync(paths.config(), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

const PATH_KEYS = new Set([
  'version', 'provider', 'model', 'smallModel', 'theme', 'shell', 'telemetry',
  'permissions', 'agent', 'context', 'ui', 'hooks', 'mcpServers', 'providers',
]);

/** Read a dotted path like ui.statusline or permissions.mode. */
export function getConfigValue(config: Config, dotted: string): unknown {
  let current: unknown = config;
  for (const key of dotted.split('.')) {
    if (!isObject(current) || !(key in current)) return undefined;
    current = current[key as keyof typeof current];
  }
  return current;
}

/** Set a dotted path with JSON-or-string coercion. Returns the updated config. */
export function setConfigValue(config: Config, dotted: string, raw: string): { config: Config; value: unknown } {
  const keys = dotted.split('.');
  const rootKey = keys[0];
  if (!rootKey || !PATH_KEYS.has(rootKey)) {
    throw new Error(`Unknown setting "${dotted}". Try: nexuscode config list`);
  }
  const clone = structuredClone(config);
  let target: Record<string, unknown> = clone as unknown as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const key = keys[i]!;
    const next = target[key];
    if (!isObject(next)) throw new Error(`"${keys.slice(0, i + 1).join('.')}" is not a section`);
    target[key] = { ...next };
    target = target[key] as Record<string, unknown>;
  }
  const leaf = keys[keys.length - 1]!;
  const value = coerce(raw);
  target[leaf] = value;
  return { config: clone, value };
}

function coerce(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** Default model per provider when the configured one does not belong. */
export function defaultModelFor(provider: string): string {
  switch (provider) {
    case 'xai':
    case 'together':
    case 'fireworks':
      return '';
    case 'nexuslocal':
      return 'nexus-python-v1';
    case 'anthropic':
      return 'claude-sonnet-4-5';
    case 'openai':
      return 'gpt-5';
    case 'deepseek':
      return 'deepseek-chat';
    case 'openrouter':
      return 'qwen/qwen3-coder:free';
    case 'ollama':
      return 'qwen3-coder';
    case 'groq':
      return 'llama-3.3-70b-versatile';
    case 'gemini':
      return 'gemini-2.5-flash';
    case 'mistral':
      return 'devstral-small-latest';
    case 'cerebras':
      return 'llama-3.3-70b';
    case 'lmstudio':
    case 'llamacpp':
    case 'vllm':
      return 'local-model';
    default:
      return 'gpt-4.1';
  }
}
