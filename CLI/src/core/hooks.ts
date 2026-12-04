/**
 * Lifecycle hooks: shell commands the user configures to run around tool calls
 * and prompts. They receive a JSON payload on stdin and can block a call by
 * exiting with code 2.
 *
 * Hooks run with the user's own permissions — they are configuration, not a
 * sandbox, and are only ever taken from the user's config file.
 */
import { spawn } from 'node:child_process';
import type { HookConfig } from './config.ts';

export type HookEvent = 'PreToolUse' | 'PostToolUse' | 'UserPromptSubmit';

export interface HookPayload {
  event: HookEvent;
  cwd: string;
  sessionId?: string;
  tool?: string;
  input?: Record<string, unknown>;
  prompt?: string;
  /** What the tool returned (PostToolUse only). */
  result?: string;
}

export interface HookOutcome {
  blocked: boolean;
  reason?: string;
  /** stdout/stderr from every hook that ran, trimmed and capped. */
  output: string;
  ran: number;
}

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 8_000;

/** `matcher` is a regular expression over the tool name; empty or `*` matches all. */
export function hookMatcherMatches(matcher: string | undefined, tool: string): boolean {
  const pattern = matcher?.trim();
  if (!pattern || pattern === '*') return true;
  try {
    return new RegExp(`^(?:${pattern})$`, 'i').test(tool);
  } catch {
    return pattern.toLowerCase() === tool.toLowerCase();
  }
}

export async function runHooks(
  event: HookEvent,
  payload: HookPayload,
  hooks: HookConfig | undefined,
  signal?: AbortSignal,
): Promise<HookOutcome> {
  const entries = hooks?.[event];
  if (!entries || !entries.length) return { blocked: false, output: '', ran: 0 };
  const tool = payload.tool ?? '';
  const matched = entries.filter(
    (entry) => entry && typeof entry.command === 'string' && entry.command.trim() !== '' && hookMatcherMatches(entry.matcher, tool),
  );
  const outputs: string[] = [];
  let ran = 0;
  for (const entry of matched) {
    if (signal?.aborted) break;
    const result = await runHookCommand(entry.command, payload, signal);
    ran += 1;
    const text = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n').slice(0, MAX_OUTPUT);
    if (text) outputs.push(text);
    if (result.exitCode === 2) {
      return {
        blocked: true,
        reason: text || `the ${event} hook exited with code 2`,
        output: outputs.join('\n').slice(0, MAX_OUTPUT),
        ran,
      };
    }
  }
  return { blocked: false, output: outputs.join('\n').slice(0, MAX_OUTPUT), ran };
}

interface HookProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function runHookCommand(command: string, payload: HookPayload, signal?: AbortSignal): Promise<HookProcessResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (result: HookProcessResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    let child;
    try {
      child = spawn(command, {
        shell: true,
        cwd: payload.cwd,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          NEXUSCODE_HOOK_EVENT: payload.event,
          ...(payload.tool ? { NEXUSCODE_HOOK_TOOL: payload.tool } : {}),
          ...(payload.sessionId ? { NEXUSCODE_SESSION_ID: payload.sessionId } : {}),
        },
      });
    } catch (error) {
      resolve({ exitCode: 1, stdout: '', stderr: (error as Error).message, timedOut: false });
      return;
    }

    const killTree = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        killer.on('error', () => { child.kill(); });
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch { child.kill(); }
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
      finish({ exitCode: null, stdout, stderr, timedOut: true });
    }, TIMEOUT_MS);
    const onAbort = () => {
      killTree();
      finish({ exitCode: null, stdout, stderr, timedOut: false });
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString('utf8')).slice(0, MAX_OUTPUT);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(0, MAX_OUTPUT);
    });
    child.on('error', (error) => {
      finish({ exitCode: 1, stdout, stderr: stderr || error.message, timedOut: false });
    });
    child.on('close', (code) => {
      finish({ exitCode: code, stdout, stderr, timedOut });
    });
    child.stdin?.on('error', () => {
      /* the hook may not read stdin */
    });
    try {
      child.stdin?.end(JSON.stringify({ ...payload, event: payload.event }));
    } catch {
      /* closed early */
    }
  });
}
