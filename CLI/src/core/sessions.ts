/** Session persistence: every conversation can be resumed. */
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ensureDir, paths } from './paths.ts';
import type { Message } from './messages.ts';
import type { TodoItem } from '../tools/types.ts';
import { textOf } from './messages.ts';
import type { Checkpoint } from './checkpoints.ts';

export interface SessionUsage {
  inputTokens: number;
  outputTokens: number;
  cost: number;
}

export interface SessionData {
  id: string;
  title: string;
  cwd: string;
  provider: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  todos: TodoItem[];
  /** Points `/rewind` can return to, oldest first. */
  checkpoints: Checkpoint[];
  usage: SessionUsage;
  turns: number;
  version: number;
}

export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: number;
  messages: number;
  model: string;
  cwd: string;
}

const SESSION_VERSION = 1;
const SESSION_ID = /^\d{8}-\d{6}-[a-z0-9]{0,4}$/;

/** Resolve the project directory for a resumed session, honoring an explicit override. */
export function resolveSessionCwd(
  sessionCwd: string | undefined,
  currentCwd: string,
  cwdOverride = false,
): string {
  if (cwdOverride || !sessionCwd) return currentCwd;
  try {
    return statSync(sessionCwd).isDirectory() ? sessionCwd : currentCwd;
  } catch {
    return currentCwd;
  }
}

export function newSessionId(): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  const rand = Math.random().toString(36).slice(2, 6);
  return `${stamp}-${rand}`;
}

export function createSession(input: {
  cwd: string;
  provider: string;
  model: string;
}): SessionData {
  const now = Date.now();
  return {
    id: newSessionId(),
    title: 'New session',
    cwd: input.cwd,
    provider: input.provider,
    model: input.model,
    createdAt: now,
    updatedAt: now,
    messages: [],
    todos: [],
    checkpoints: [],
    usage: { inputTokens: 0, outputTokens: 0, cost: 0 },
    turns: 0,
    version: SESSION_VERSION,
  };
}

export function titleFromMessages(messages: Message[]): string {
  const first = messages.find((m) => m.role === 'user' && textOf(m).trim() !== '');
  if (!first) return 'New session';
  const text = textOf(first).replace(/\s+/g, ' ').trim();
  return text.length > 64 ? `${text.slice(0, 61)}…` : text || 'New session';
}

export function saveSession(session: SessionData): void {
  if (!SESSION_ID.test(session.id)) throw new Error('Invalid session ID.');
  ensureDir(paths.sessions());
  session.updatedAt = Date.now();
  session.title = titleFromMessages(session.messages);
  const target = paths.session(session.id);
  const pending = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(pending, JSON.stringify(session, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(pending, target);
  } finally {
    rmSync(pending, { force: true });
  }
}

export function loadSession(id: string): SessionData | null {
  if (!SESSION_ID.test(id)) return null;
  const file = paths.session(id);
  if (!existsSync(file)) return null;
  try {
    return parseSession(JSON.parse(readFileSync(file, 'utf8')), id);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validMessage(value: unknown): value is Message {
  if (!isRecord(value) || (value.role !== 'user' && value.role !== 'assistant') || !Array.isArray(value.content)) return false;
  if (value.reasoning !== undefined && typeof value.reasoning !== 'string') return false;
  if (value.ts !== undefined && !nonnegative(value.ts)) return false;
  return value.content.every((block: unknown) => {
    if (!isRecord(block)) return false;
    switch (block.type) {
      case 'text': return typeof block.text === 'string';
      case 'tool_use': return typeof block.id === 'string' && typeof block.name === 'string' && isRecord(block.input);
      case 'tool_result': return typeof block.tool_use_id === 'string' && typeof block.content === 'string'
        && (block.is_error === undefined || typeof block.is_error === 'boolean');
      default: return false;
    }
  });
}

/** Treat persisted JSON as input, sharing validation between listing and resume. */
function parseSession(raw: unknown, id: string): SessionData | null {
  if (!isRecord(raw) || raw.id !== id || !Array.isArray(raw.messages) || !raw.messages.every(validMessage)) return null;
  if (typeof raw.cwd !== 'string' || typeof raw.provider !== 'string' || !raw.provider
    || typeof raw.model !== 'string' || !raw.model) return null;
  if (raw.version !== undefined && raw.version !== SESSION_VERSION) return null;
  const createdAt = raw.createdAt ?? 0;
  const updatedAt = raw.updatedAt ?? createdAt;
  const turns = raw.turns ?? 0;
  if (!nonnegative(createdAt) || !nonnegative(updatedAt) || !nonnegative(turns) || !Number.isSafeInteger(turns)) return null;
  const usage = raw.usage ?? { inputTokens: 0, outputTokens: 0, cost: 0 };
  if (!isRecord(usage) || !nonnegative(usage.inputTokens) || !nonnegative(usage.outputTokens) || !nonnegative(usage.cost)) return null;
  const todos = raw.todos ?? [];
  if (!Array.isArray(todos) || !todos.every(item => isRecord(item) && typeof item.content === 'string'
    && (item.status === 'pending' || item.status === 'in_progress' || item.status === 'completed')
    && (item.activeForm === undefined || typeof item.activeForm === 'string'))) return null;
  if (raw.title !== undefined && typeof raw.title !== 'string') return null;
  // Checkpoints are additive: drop malformed entries instead of rejecting a session.
  const checkpoints: Checkpoint[] = Array.isArray(raw.checkpoints)
    ? raw.checkpoints.filter((item): item is Checkpoint => isRecord(item)
      && nonnegative(item.turn) && Number.isSafeInteger(item.turn)
      && nonnegative(item.index) && Number.isSafeInteger(item.index)
      && nonnegative(item.at) && typeof item.label === 'string')
    : [];
  return { id, cwd: raw.cwd, provider: raw.provider, model: raw.model, messages: raw.messages,
    title: raw.title || titleFromMessages(raw.messages), createdAt, updatedAt, turns,
    usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cost: usage.cost },
    todos, checkpoints, version: SESSION_VERSION };
}

/** List recent sessions, optionally matching an ID, title, model or project path. */
export function listSessions(limit = 20, query = ''): SessionSummary[] {
  const dir = paths.sessions();
  if (!existsSync(dir)) return [];
  const needle = query.trim().toLowerCase();
  const out: SessionSummary[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json') || !SESSION_ID.test(name.slice(0, -5))) continue;
    try {
      const data = loadSession(name.slice(0, -5));
      if (!data) continue;
      const summary = {
        id: data.id,
        title: data.title || titleFromMessages(data.messages ?? []),
        updatedAt: data.updatedAt ?? 0,
        messages: data.messages?.length ?? 0,
        model: data.model ?? '',
        cwd: data.cwd ?? '',
      };
      if (needle && ![summary.id, summary.title, summary.model, summary.cwd]
        .some((value) => typeof value === 'string' && value.toLowerCase().includes(needle))) continue;
      out.push(summary);
    } catch {
      /* skip corrupt */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

export function latestSession(): SessionData | null {
  const [first] = listSessions(1);
  return first ? loadSession(first.id) : null;
}

export function deleteSession(id: string): boolean {
  if (!SESSION_ID.test(id)) return false;
  const file = paths.session(id);
  if (!existsSync(file)) return false;
  unlinkSync(file);
  return true;
}

export function searchSessions(query: string, limit = 10): SessionSummary[] {
  return listSessions(limit, query);
}
