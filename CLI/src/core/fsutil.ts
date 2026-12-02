/** Filesystem helpers shared by tools. */
import { existsSync, promises as fs, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';

export const MAX_READ_BYTES = 2 * 1024 * 1024;

export function resolvePath(cwd: string, input: string): string {
  let p = input.trim();
  if (!p) p = '.';
  if (p === '~') p = homedir();
  else if (p.startsWith('~/') || p.startsWith('~\\')) p = resolve(homedir(), p.slice(2));
  return isAbsolute(p) ? resolve(p) : resolve(cwd, p);
}

/** Resolve filesystem aliases, including parents of a not-yet-created file. */
export async function canonicalPath(path: string): Promise<string> {
  try {
    return await fs.realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // A dangling symlink is not a new file: its destination is unknown.
    try {
      await fs.lstat(path);
      throw new Error('Cannot authorize a dangling filesystem link.');
    } catch (statError) {
      if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError;
    }
    const parent = dirname(path);
    if (parent === path) throw error;
    return resolve(await canonicalPath(parent), basename(path));
  }
}

/** Path as shown to humans and to the model: relative to cwd when possible. */
export function displayPath(cwd: string, absolute: string): string {
  const rel = relative(cwd, absolute);
  if (!rel) return '.';
  if (rel.startsWith('..')) return absolute.split(sep).join('/');
  return rel.split(sep).join('/');
}

export function relativePath(cwd: string, absolute: string): string {
  return relative(cwd, absolute).split(sep).join('/') || '.';
}

export function insideCwd(cwd: string, absolute: string): boolean {
  const rel = relative(cwd, absolute);
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel);
}

export function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function dirExists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Null bytes in the first 4 KB => treat as binary. */
export function isBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 4096);
  return sample.includes(0);
}

export interface ReadTextResult {
  text: string;
  bytes: number;
  truncated: boolean;
  mtimeMs: number;
}

export async function readTextFile(path: string, maxBytes = MAX_READ_BYTES): Promise<ReadTextResult> {
  const stat = await fs.stat(path);
  if (!stat.isFile()) throw new Error(`Not a file: ${path}`);
  if (stat.size > maxBytes * 4) {
    throw new Error(`File is too large (${(stat.size / 1_048_576).toFixed(1)} MB). Limit is ${maxBytes / 1_048_576} MB.`);
  }
  const handle = await fs.open(path, 'r');
  try {
    const size = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    const slice = buffer.subarray(0, bytesRead);
    if (isBinary(slice)) throw new Error('File appears to be binary; use Bash for binary inspection.');
    return {
      text: slice.toString('utf8'),
      bytes: bytesRead,
      truncated: stat.size > bytesRead,
      mtimeMs: stat.mtimeMs,
    };
  } finally {
    await handle.close();
  }
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true });
  await fs.writeFile(path, content, 'utf8');
}

export function exists(path: string): boolean {
  return existsSync(path);
}

/** Count lines the way editors do (a trailing newline does not add a line). */
export function countLines(text: string): number {
  if (!text) return 0;
  const parts = text.split('\n');
  return text.endsWith('\n') ? parts.length - 1 : parts.length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** Normalise newlines to \n while remembering the original style. */
export function detectLineEnding(text: string): '\n' | '\r\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export function withLineNumbers(text: string, startLine = 1, width = 5): string {
  const lines = text.split('\n');
  return lines
    .map((line, i) => `${String(startLine + i).padStart(width, ' ')}│${line}`)
    .join('\n');
}
