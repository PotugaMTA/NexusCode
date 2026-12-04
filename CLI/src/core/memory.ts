/** Project memory: reading the instruction files and appending notes to them. */
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clearProjectSnapshotCache, findMemoryFiles } from './project.ts';
import { paths } from './paths.ts';

export const PROJECT_MEMORY_FILE = 'NEXUSCODE.md';

export function projectMemoryPath(cwd: string): string {
  return join(cwd, PROJECT_MEMORY_FILE);
}

export interface MemoryEntry {
  path: string;
  lines: number;
  bytes: number;
  /** User-level file shared by every project. */
  global: boolean;
}

/** Instruction files a session would load right now, plus the user-level one. */
export function memoryEntries(cwd: string): MemoryEntry[] {
  const global = paths.memory();
  const entries: MemoryEntry[] = [];
  const seen = new Set<string>();
  for (const file of findMemoryFiles(cwd)) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    entries.push(describe(file.path, file.path === global));
  }
  if (existsSync(global) && !seen.has(global)) entries.push(describe(global, true));
  return entries;
}

function describe(path: string, global: boolean): MemoryEntry {
  let lines = 0;
  let bytes = 0;
  try {
    const content = readFileSync(path, 'utf8');
    bytes = statSync(path).size;
    lines = content.split('\n').length;
  } catch {
    /* unreadable but still worth listing */
  }
  return { path, lines, bytes, global };
}

/**
 * Append one note to the project's NEXUSCODE.md, creating it when missing.
 * Only the new line is written, so hand-formatted files keep their layout.
 */
export function appendMemoryNote(cwd: string, note: string): string {
  const text = note.trim().replace(/\s*\n\s*/g, ' ');
  if (!text) throw new Error('A note is required.');
  const file = projectMemoryPath(cwd);
  if (!existsSync(file)) {
    const name = cwd.split(/[\\/]/).filter(Boolean).pop() ?? 'Project';
    writeFileSync(file, `# ${name}\n\n## Notes\n\n- ${text}\n`, 'utf8');
  } else {
    const existing = readFileSync(file, 'utf8');
    const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
    appendFileSync(file, `${separator}- ${text}\n`, 'utf8');
  }
  clearProjectSnapshotCache();
  return file;
}
