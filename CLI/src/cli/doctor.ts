/** Diagnostics: auth status, environment checks, doctor output. */
import { existsSync, accessSync, constants, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { credentialFor, envKeyFor, isKeyless, maskKey, readAuth } from '../core/auth.ts';
import type { Config } from '../core/config.ts';
import { getColorSupport, theme } from '../ui/theme.ts';
import { createPainter } from '../ui/theme.ts';
import { box, padEnd, truncate } from '../ui/layout.ts';
import { detectShell } from '../tools/bash.ts';
import { gitInfo } from '../core/project.ts';
import { paths, stateDir } from '../core/paths.ts';
import { resolveModel } from '../core/models.ts';
import { probeLocalRuntimes } from '../core/local.ts';

const P = createPainter();

export interface AuthRow {
  id: string;
  configured: boolean;
  detail: string;
}

export const KNOWN_PROVIDERS = [
  'ollama', 'lmstudio', 'llamacpp', 'vllm', 'nexuslocal',
  'groq', 'gemini', 'mistral', 'cerebras', 'openrouter',
  'anthropic', 'openai', 'deepseek', 'custom',
];

export function authStatus(config: Config): AuthRow[] {
  const stored = readAuth().providers;
  return KNOWN_PROVIDERS.map((id) => {
    const envName = envKeyFor(id);
    const envValue = envName ? process.env[envName] : undefined;
    const generic = process.env.NEXUSCODE_API_KEY;
    if (isKeyless(id)) {
      return { id, configured: true, detail: 'local runtime, no key needed' };
    }
    if (id === 'custom') {
      const base = config.providers.custom?.baseURL;
      const key = stored.custom?.apiKey;
      return {
        id,
        configured: Boolean(base),
        detail: base ? `endpoint ${base}${key ? ` · key ${maskKey(key)}` : ''}` : 'set providers.custom.baseURL in config',
      };
    }
    if (generic) return { id, configured: true, detail: 'key from NEXUSCODE_API_KEY' };
    if (envValue) return { id, configured: true, detail: `key from ${envName} (${maskKey(envValue)})` };
    if (stored[id]?.apiKey) return { id, configured: true, detail: `key stored locally (${maskKey(stored[id]!.apiKey)})` };
    return { id, configured: false, detail: envName ? `no key — set ${envName} or run auth login` : 'no key' };
  });
}

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorContext {
  config: Config;
  configPath: string;
  providerId: string;
  model: string;
  cwd: string;
  checkNetwork?: boolean;
}

export async function runChecks(ctx: DoctorContext): Promise<Check[]> {
  const checks: Check[] = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push({
    name: 'Node.js',
    status: major >= 20 ? 'ok' : 'fail',
    detail: `${process.version}${major >= 20 ? '' : ' — Node 20+ is required'}`,
  });

  checks.push({
    name: 'Config',
    status: existsSync(ctx.configPath) ? 'ok' : 'warn',
    detail: existsSync(ctx.configPath) ? ctx.configPath : 'not created yet (defaults are in use)',
  });

  try {
    accessSync(stateDir(), constants.W_OK);
    checks.push({ name: 'State directory', status: 'ok', detail: stateDir() });
  } catch {
    checks.push({ name: 'State directory', status: 'fail', detail: `${stateDir()} is not writable` });
  }

  const credential = credentialFor(ctx.providerId);
  checks.push({
    name: `Auth · ${ctx.providerId}`,
    status: credential || isKeyless(ctx.providerId) || ctx.providerId === 'mock' ? 'ok' : 'fail',
    detail: credential
      ? `${credential.source === 'env' ? 'environment' : 'stored'} key ${maskKey(credential.apiKey)}`
      : isKeyless(ctx.providerId)
        ? 'local runtime'
        : `no key — run nexuscode auth login --provider ${ctx.providerId}`,
  });

  const model = resolveModel(ctx.providerId, ctx.model);
  // Local runtimes serve whatever they were given; only a cloud provider can have
  // a model id that is genuinely unknown here.
  const localModel = isKeyless(ctx.providerId);
  checks.push({
    name: 'Model',
    status: model.info || localModel ? 'ok' : 'warn',
    detail: model.info
      ? `${model.label} · ${model.contextWindow.toLocaleString()} context · ${model.provider}`
      : localModel
        ? `${ctx.model} · served by ${ctx.providerId} (${model.contextWindow.toLocaleString()} context assumed)`
        : `${ctx.model} (unknown model: pricing and context size are estimates)`,
  });

  const localRuntimes = await probeLocalRuntimes(700);
  const runningLocal = localRuntimes.filter((runtime) => runtime.available);
  checks.push({
    name: 'Local runtimes',
    status: 'ok',
    detail: runningLocal.length
      ? runningLocal.map((runtime) => `${runtime.label} (${runtime.models.length} models)`).join(', ')
      : 'none running — ollama / lmstudio / llamacpp / vllm / nexuslocal',
  });

  const shell = detectShell(ctx.config.shell);
  checks.push({
    name: 'Shell',
    status: existsSync(shell.file) ? 'ok' : 'warn',
    detail: `${shell.file} (${shell.label})`,
  });

  const git = await gitInfo(ctx.cwd);
  checks.push({
    name: 'Git',
    status: git ? 'ok' : 'warn',
    detail: git ? `${git.branch} · ${git.dirty} uncommitted` : 'not a git repository',
  });

  checks.push({
    name: 'Terminal',
    status: 'ok',
    detail: `${getColorSupport()} colour · ${process.stdout.columns ?? '?'}x${process.stdout.rows ?? '?'} · ${process.platform}`,
  });

  const sessionsDir = paths.sessions();
  let sessionCount = 0;
  try {
    sessionCount = existsSync(sessionsDir) && statSync(sessionsDir).isDirectory()
      ? readdirSync(sessionsDir).filter((f) => f.endsWith('.json')).length
      : 0;
  } catch {
    sessionCount = 0;
  }
  checks.push({
    name: 'Sessions',
    status: 'ok',
    detail: `${sessionCount} saved · ${join(stateDir(), 'sessions')}`,
  });

  const mcpServers = Object.keys(ctx.config.mcpServers ?? {});
  checks.push({
    name: 'MCP',
    status: 'ok',
    detail: mcpServers.length ? `${mcpServers.length} server(s): ${mcpServers.join(', ')}` : 'no servers configured',
  });

  const memory = ['NEXUSCODE.md', '.nexuscode/instructions.md'].find((name) => existsSync(join(ctx.cwd, name)));
  checks.push({
    name: 'Memory',
    status: memory ? 'ok' : 'warn',
    detail: memory ? `${memory} loaded` : 'no NEXUSCODE.md — run /init',
  });

  if (ctx.checkNetwork) {
    const started = Date.now();
    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'OPTIONS',
        signal: AbortSignal.timeout(6000),
      });
      checks.push({
        name: 'Network',
        status: 'ok',
        detail: `reachable (${Date.now() - started}ms) — HTTP ${response.status}`,
      });
    } catch (error) {
      checks.push({
        name: 'Network',
        status: 'warn',
        detail: `could not reach api.anthropic.com: ${(error as Error).message}`,
      });
    }
  }

  return checks;
}

export function printDoctor(ui: { blank(): void; lines(items: string[]): void; line(text?: string): void; hint?(text: string): void; columns: number }, checks: Check[], configPath: string): void {
  const c = theme().colors;
  const marks: Record<CheckStatus, string> = {
    ok: P.fg(c.success)('✓'),
    warn: P.fg(c.warn)('▲'),
    fail: P.fg(c.error)('×'),
  };
  const body = checks.map(
    (check) => `${marks[check.status]} ${P.fg(c.text)(padEnd(check.name, 18))}${P.fg(c.muted)(truncate(check.detail, ui.columns - 26))}`,
  );
  const failures = checks.filter((check) => check.status === 'fail').length;
  const warnings = checks.filter((check) => check.status === 'warn').length;
  const summary =
    failures > 0
      ? P.fg(c.error)(`${failures} problem${failures === 1 ? '' : 's'} to fix`)
      : warnings > 0
        ? P.fg(c.warn)(`healthy, ${warnings} warning${warnings === 1 ? '' : 's'}`)
        : P.fg(c.success)('everything looks good');

  ui.blank();
  ui.lines(
    box([...body, '', summary], {
      title: P.fg(c.primary)('Doctor'),
      titleRight: P.fg(c.dim)(`v1.1.0`),
      width: Math.min(ui.columns - 4, 96),
      borderColor: P.fg(c.border),
      margin: 2,
    }),
  );
  ui.hint?.(`config: ${configPath}`);
  ui.blank();
}
