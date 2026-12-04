/** Shell execution with streaming limits, timeouts and tree-kill. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dangerousCommand } from '../core/permissions.ts';
import { truncateText } from '../core/messages.ts';
import type { Tool, ToolResult } from './types.ts';

export const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_TIMEOUT_MS = 600_000;

/** Clamp a requested timeout into what the tool actually enforces. */
export function resolveTimeout(requested?: number): number {
  return Math.max(1000, Math.min(requested ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS));
}

export interface ShellSpec {
  file: string;
  args: string[];
  label: string;
}

const WIN_BASH_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe') : '',
].filter(Boolean);

/** Pick a shell: explicit config wins, then git-bash on Windows, then the OS default. */
export function detectShell(configured?: string): ShellSpec {
  const explicit = configured || process.env.NEXUSCODE_SHELL;
  if (explicit) {
    const base = explicit.toLowerCase();
    if (base.includes('powershell') || base.includes('pwsh')) {
      return { file: explicit, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'], label: 'powershell' };
    }
    if (base.includes('cmd.exe')) {
      return { file: explicit, args: ['/d', '/s', '/c'], label: 'cmd' };
    }
    return { file: explicit, args: ['-c'], label: 'shell' };
  }
  if (process.platform === 'win32') {
    const bash = WIN_BASH_CANDIDATES.find((candidate) => existsSync(candidate));
    if (bash) return { file: bash, args: ['-c'], label: 'git-bash' };
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c'], label: 'cmd' };
  }
  const shell = process.env.SHELL || '/bin/sh';
  return { file: shell, args: ['-c'], label: shell.split('/').pop() ?? 'sh' };
}

export function commandEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PAGER: 'cat',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
    NEXUSCODE: '1',
    ...extra,
  };
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  signal?: string;
}

const KEEP_BYTES = 400_000;

export async function runCommand(
  command: string,
  options: {
    cwd: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    shell?: ShellSpec;
    env?: Record<string, string>;
  },
): Promise<CommandResult> {
  const shell = options.shell ?? detectShell();
  const started = Date.now();
  const timeoutMs = resolveTimeout(options.timeoutMs);

  return new Promise<CommandResult>((resolve) => {
    let child;
    try {
      child = spawn(shell.file, [...shell.args, command], {
        cwd: options.cwd,
        env: commandEnv(options.env),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
    } catch (error) {
      resolve({
        stdout: '',
        stderr: `Failed to start shell (${shell.file}): ${(error as Error).message}`,
        exitCode: null,
        timedOut: false,
        aborted: false,
        durationMs: Date.now() - started,
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const append = (current: string, chunk: Buffer): string => {
      const next = current + chunk.toString('utf8');
      return next.length > KEEP_BYTES ? next.slice(next.length - KEEP_BYTES) : next;
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });

    const killTree = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          try {
            child.kill('SIGTERM');
          } catch {
            /* gone */
          }
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);
    timer.unref?.();

    const onAbort = () => {
      aborted = true;
      killTree();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (exitCode: number | null, signal?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        stdout,
        stderr,
        exitCode,
        timedOut,
        aborted,
        durationMs: Date.now() - started,
        ...(signal ? { signal } : {}),
      });
    };

    child.on('error', (error) => {
      stderr += `\n${error.message}`;
      finish(null);
    });
    child.on('close', (code, signal) => finish(code, signal ?? undefined));
  });
}

export const bashTool: Tool<{ command: string; timeout?: number; description?: string }> = {
  name: 'Bash',
  description:
    'Run a shell command in the project directory and return its output. Use it for builds, tests, git and ' +
    'inspecting the environment. Commands run non-interactively: avoid anything that waits for input. ' +
    'Prefer the dedicated Read/Edit/Grep tools for file work.',
  category: 'execute',
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'The command line to run.' },
      timeout: { type: 'number', description: `Timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, min 1000, max ${MAX_TIMEOUT_MS}).` },
      description: { type: 'string', description: 'Short human description of what this does.' },
    },
    required: ['command'],
  },
  title: (input) => `Bash · ${input.description || input.command}`,
  async run(ctx, input): Promise<ToolResult> {
    const command = String(input.command ?? '').trim();
    if (!command) return { isError: true, output: 'Empty command.', summary: 'empty command' };

    const danger = dangerousCommand(command);
    ctx.onProgress?.(`running ${truncateText(command, 60)}`);

    const result = await runCommand(command, {
      cwd: ctx.cwd,
      timeoutMs: input.timeout,
      signal: ctx.signal,
      shell: detectShell(ctx.config.shell),
    });

    if (result.aborted) {
      return {
        isError: true,
        output: `Command interrupted.\n$ ${command}`,
        summary: 'interrupted',
        display: { kind: 'command', command, exitCode: result.exitCode, durationMs: result.durationMs },
      };
    }
    if (result.timedOut) {
      const limit = resolveTimeout(input.timeout);
      const tail = [result.stdout, result.stderr].filter((part) => part.trim().length > 0).join('\n');
      return {
        isError: true,
        output: `Command timed out after ${(limit / 1000).toFixed(1)}s and was killed.\n$ ${command}\n${truncateText(tail, 4000)}`,
        summary: 'timed out',
        display: {
          kind: 'command',
          command,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          timedOut: true,
          ...commandPreview(stripAnsi(result.stdout), stripAnsi(result.stderr), 8),
        },
      };
    }

    const stdout = stripAnsi(result.stdout).trimEnd();
    const stderr = stripAnsi(result.stderr).trimEnd();
    const exit = result.exitCode ?? 1;
    const preview = commandPreview(stdout, stderr, 8);
    const parts: string[] = [`$ ${command}`, `exit code: ${exit}  (${(result.durationMs / 1000).toFixed(2)}s)`];
    if (stdout) parts.push(`stdout:\n${stdout}`);
    if (stderr) parts.push(`stderr:\n${stderr}`);
    if (!stdout && !stderr) parts.push('(no output)');
    if (danger) parts.push(`warning: this command ${danger}.`);

    return {
      output: truncateText(parts.join('\n\n'), 30_000),
      isError: exit !== 0,
      summary: exit === 0 ? `exit 0 · ${(result.durationMs / 1000).toFixed(1)}s` : `exit ${exit}`,
      display: { kind: 'command', command, exitCode: exit, durationMs: result.durationMs, lines: preview.lines, more: preview.more },
    };
  },
};

/** First lines of a command's output, for the transcript card. */
export function commandPreview(
  stdout: string,
  stderr: string,
  max = 8,
): { lines: string[]; more: number } {
  const all = [...stdout.split('\n'), ...stderr.split('\n')].map((line) => line.replace(/\s+$/, ''));
  while (all.length && all[0] === '') all.shift();
  while (all.length && all[all.length - 1] === '') all.pop();
  const lines = all.slice(0, Math.max(0, max));
  return { lines, more: Math.max(0, all.length - lines.length) };
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}
