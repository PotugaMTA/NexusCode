/** Session persistence: every conversation can be resumed. */
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ensureDir, paths } from './paths.ts';
import type { Message } from './messages.ts';
import type { TodoItem } from '../tools/types.ts';
import { textOf } from './messages.ts';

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
    const raw = JSON.parse(readFileSync(file, 'utf8')) as SessionData;
    if (raw.id !== id || !Array.isArray(raw.messages)) return null;
    return { ...raw, version: raw.version ?? SESSION_VERSION };
  } catch {
    return null;
  }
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
      const data = JSON.parse(readFileSync(join(dir, name), 'utf8')) as SessionData;
      if (data.id !== name.slice(0, -5) || !Array.isArray(data.messages)) continue;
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
