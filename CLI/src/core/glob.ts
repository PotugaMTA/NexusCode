/** Glob matching and recursive file walking, with no dependencies. */
import { promises as fs } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const DEFAULT_IGNORES = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  'target', '.venv', 'venv', '__pycache__', '.mypy_cache', '.pytest_cache',
  'coverage', '.turbo', '.cache', '.parcel-cache', '.gradle', '.idea', 'vendor',
  '.terraform', 'Pods', '.DS_Store',
]);

const IGNORE_FILE_LIMIT = 2 * 1024 * 1024;

export interface GlobOptions {
  ignores?: Set<string>;
  maxFiles?: number;
  followSymlinks?: boolean;
}

/** Convert a glob to a RegExp anchored at the end. Supports **, *, ?, {a,b}, [abc]. */
export function globToRegExp(pattern: string): RegExp {
  let out = '';
  const src = pattern.replace(/\\/g, '/');
  let braceDepth = 0;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (ch === '*') {
      if (src[i + 1] === '*') {
        // **/ matches zero or more directories.
        if (src[i + 2] === '/') {
          out += '(?:[^/]+/)*';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '{') {
      braceDepth += 1;
      out += '(?:';
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
      out += ')';
    } else if (ch === ',' && braceDepth > 0) {
      out += '|';
    } else if (ch === '[') {
      const end = src.indexOf(']', i);
      if (end > i) {
        let cls = src.slice(i, end + 1);
        if (cls.startsWith('[!')) cls = `[^${cls.slice(2)}`;
        out += cls;
        i = end;
      } else {
        out += '\\[';
      }
    } else {
      out += ch.replace(/[.+^$()|\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`, process.platform === 'win32' ? 'i' : '');
}

/** Match a path against a glob. Patterns without a slash match the basename. */
export function matchGlob(pattern: string, filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  if (!pattern.includes('/')) {
    const base = normalized.slice(normalized.lastIndexOf('/') + 1);
    return globToRegExp(pattern).test(base);
  }
  const regex = globToRegExp(pattern);
  return regex.test(normalized);
}

/** Walk a directory tree, yielding posix-style relative file paths. */
export async function* walkFiles(root: string, options: GlobOptions = {}): AsyncGenerator<string> {
  const ignores = options.ignores ?? DEFAULT_IGNORES;
  const maxFiles = options.maxFiles ?? 20_000;
  let seen = 0;
  const stack: string[] = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (ignores.has(entry.name) || entry.name.startsWith('.git')) continue;
        stack.push(full);
      } else if (entry.isFile() || (entry.isSymbolicLink() && options.followSymlinks)) {
        seen += 1;
        if (seen > maxFiles) return;
        yield relative(root, full).split(sep).join('/');
      }
    }
  }
}

/** Find files under `root` matching one or more globs, newest first. */
export async function findFiles(
  root: string,
  patterns: string | string[],
  options: GlobOptions & { limit?: number } = {},
): Promise<string[]> {
  const list = Array.isArray(patterns) ? patterns : [patterns];
  const results: Array<{ path: string; mtime: number }> = [];
  const limit = options.limit ?? 200;
  for await (const file of walkFiles(root, options)) {
    if (!list.some((pattern) => matchGlob(pattern, file))) continue;
    let mtime = 0;
    try {
      mtime = (await fs.stat(join(root, file))).mtimeMs;
    } catch {
      continue;
    }
    results.push({ path: file, mtime });
    if (results.length > limit * 8) break;
  }
  results.sort((a, b) => b.mtime - a.mtime);
  return results.slice(0, limit).map((r) => r.path);
}

/** Read only the first bytes of a file (for binary checks). */
export async function readHead(file: string, bytes = 4096): Promise<Buffer> {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export { IGNORE_FILE_LIMIT };
