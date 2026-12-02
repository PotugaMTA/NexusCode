/** Filesystem locations for NexusCode state (config, auth, sessions, history). */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

export const APP_NAME = 'nexuscode';
export const STATE_DIR = '.nexuscode';

export function homeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || homedir();
}

/** Root of NexusCode's private state. Override with NEXUSCODE_HOME. */
export function stateDir(): string {
  const custom = process.env.NEXUSCODE_HOME;
  return custom ? resolve(custom) : join(homeDir(), STATE_DIR);
}

export const paths = {
  root: () => stateDir(),
  config: () => join(stateDir(), 'config.json'),
  auth: () => join(stateDir(), 'auth.json'),
  history: () => join(stateDir(), 'history.json'),
  sessions: () => join(stateDir(), 'sessions'),
  session: (id: string) => join(stateDir(), 'sessions', `${id}.json`),
  sessionIndex: () => join(stateDir(), 'sessions', 'index.json'),
  backups: () => join(stateDir(), 'backups'),
  sessionBackups: (id: string) => join(stateDir(), 'backups', id),
  logs: () => join(stateDir(), 'logs'),
  log: (name: string) => join(stateDir(), 'logs', `${name}.log`),
  cache: () => join(stateDir(), 'cache'),
  memory: () => join(stateDir(), 'NEXUSCODE.md'),
  settings: () => join(stateDir(), 'settings.json'),
};

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function ensureState(): void {
  ensureDir(paths.root());
  ensureDir(paths.sessions());
  ensureDir(paths.backups());
  ensureDir(paths.logs());
}
