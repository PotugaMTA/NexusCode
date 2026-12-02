/** Per-session file backups so `/undo` can put things back. */
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { ensureDir, paths } from './paths.ts';

export interface BackupRecord {
  file: string;
  at: number;
  path: string;
  existed: boolean;
}

interface BackupFile {
  file: string;
  at: number;
  existed: boolean;
  content: string | null;
}

function safeName(file: string): string {
  return basename(file).replace(/[^\w.-]+/g, '_').slice(0, 60);
}

function readBackup(path: string): BackupFile | null {
  try {
    const record = JSON.parse(readFileSync(path, 'utf8')) as BackupFile | null;
    if (!record || typeof record.file !== 'string' || !isAbsolute(record.file)
      || !Number.isSafeInteger(record.at) || record.at < 0
      || typeof record.existed !== 'boolean'
      || (record.existed ? typeof record.content !== 'string' : record.content !== null)) return null;
    return record;
  } catch {
    return null;
  }
}

/** Save the pre-edit contents of `file`. Returns the backup path. */
export function backupContent(sessionId: string, file: string, content: string | null): string {
  const dir = ensureDir(paths.sessionBackups(sessionId));
  // Keep the undo order across restarts, same-millisecond edits and clock changes.
  // Read only filenames here: backup contents may be large.
  const at = readdirSync(dir).reduce((next, name) => {
    const previous = /^(\d+)-.+\.json$/.exec(name);
    const timestamp = previous ? Number(previous[1]) : NaN;
    return Number.isSafeInteger(timestamp) && timestamp < Number.MAX_SAFE_INTEGER
      ? Math.max(next, timestamp + 1) : next;
  }, Date.now());
  const path = join(dir, `${at}-${randomUUID()}-${safeName(file)}.json`);
  const record: BackupFile = { file: resolve(file), at, existed: content !== null, content };
  writeFileSync(path, JSON.stringify(record), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  return path;
}

export function listBackups(sessionId: string): BackupRecord[] {
  const dir = paths.sessionBackups(sessionId);
  if (!existsSync(dir)) return [];
  const out: BackupRecord[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const path = join(dir, name);
    const record = readBackup(path);
    if (record) {
      out.push({ file: record.file, at: record.at, path, existed: record.existed });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

export interface UndoResult {
  file: string;
  restored: boolean;
  deleted: boolean;
}

/** Restore the most recent backup; deletes the file if it did not exist before. */
export function undoLast(sessionId: string): UndoResult | null {
  const [latest] = listBackups(sessionId);
  if (!latest) return null;
  const record = readBackup(latest.path);
  if (!record) return null;
  if (record.existed && record.content !== null) {
    writeFileSync(record.file, record.content, 'utf8');
    unlinkSync(latest.path);
    return { file: record.file, restored: true, deleted: false };
  }
  if (existsSync(record.file)) {
    unlinkSync(record.file);
    unlinkSync(latest.path);
    return { file: record.file, restored: false, deleted: true };
  }
  unlinkSync(latest.path);
  return { file: record.file, restored: false, deleted: false };
}
