/** Per-session file backups so `/undo` can put things back. */
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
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

/** Save the pre-edit contents of `file`. Returns the backup path. */
export function backupContent(sessionId: string, file: string, content: string | null): string {
  const dir = ensureDir(paths.sessionBackups(sessionId));
  const at = Date.now();
  const path = join(dir, `${at}-${safeName(file)}.json`);
  const record: BackupFile = { file, at, existed: content !== null, content };
  writeFileSync(path, JSON.stringify(record), 'utf8');
  return path;
}

export function listBackups(sessionId: string): BackupRecord[] {
  const dir = paths.sessionBackups(sessionId);
  if (!existsSync(dir)) return [];
  const out: BackupRecord[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const path = join(dir, name);
    try {
      const record = JSON.parse(readFileSync(path, 'utf8')) as BackupFile;
      out.push({ file: record.file, at: record.at, path, existed: record.existed });
    } catch {
      /* skip corrupt backups */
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
  const record = JSON.parse(readFileSync(latest.path, 'utf8')) as BackupFile;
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
