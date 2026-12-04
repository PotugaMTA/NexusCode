/** Project awareness: git state, memory files, environment summary. */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { displayPath, dirExists } from './fsutil.ts';
import { paths } from './paths.ts';

const exec = promisify(execFile);

export interface GitInfo {
  branch: string;
  ahead: number;
  behind: number;
  dirty: number;
  root?: string;
}

export async function gitInfo(cwd: string): Promise<GitInfo | null> {
  try {
    const { stdout: branchOut } = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeout: 4000 });
    const branch = branchOut.trim();
    let dirty = 0;
    try {
      const { stdout: status } = await exec('git', ['status', '--porcelain'], { cwd, timeout: 4000 });
      dirty = status.split('\n').filter((line) => line.trim() !== '').length;
    } catch {
      /* ignore */
    }
    let ahead = 0;
    let behind = 0;
    try {
      const { stdout } = await exec('git', ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], {
        cwd,
        timeout: 4000,
      });
      const [b, a] = stdout.trim().split(/\s+/).map(Number);
      behind = b ?? 0;
      ahead = a ?? 0;
    } catch {
      /* no upstream */
    }
    return { branch, ahead, behind, dirty };
  } catch {
    return null;
  }
}

const MEMORY_NAMES = ['NEXUSCODE.md', 'CLAUDE.md', 'AGENTS.md', '.nexuscode/instructions.md'];

export interface MemoryFile {
  path: string;
  content: string;
}

/** Find instruction files from cwd upwards (nearest first), capped in size. */
export function findMemoryFiles(cwd: string): MemoryFile[] {
  const found: MemoryFile[] = [];
  let dir = resolve(cwd);
  const seen = new Set<string>();
  for (let depth = 0; depth < 6; depth += 1) {
    for (const name of MEMORY_NAMES) {
      const candidate = join(dir, name);
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      if (!existsSync(candidate)) continue;
      try {
        const content = readFileSync(candidate, 'utf8');
        found.push({ path: candidate, content: content.slice(0, 20_000) });
      } catch {
        /* unreadable */
      }
    }
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  // User-level memory applies to every project; it is loaded last so the
  // project's own instructions take precedence in the prompt.
  const global = paths.memory();
  if (!seen.has(global) && existsSync(global)) {
    try {
      found.push({ path: global, content: readFileSync(global, 'utf8').slice(0, 20_000) });
    } catch {
      /* unreadable */
    }
  }
  return found;
}

export interface ProjectSnapshot {
  cwd: string;
  git: GitInfo | null;
  memory: MemoryFile[];
  topLevel: string[];
  packageManager: 'npm' | 'pnpm' | 'yarn' | 'bun' | null;
  languageHints: string[];
}

/** Cached so a turn does not re-walk the filesystem for every subagent. */
let snapshotCache: { cwd: string; at: number; value: ProjectSnapshot } | null = null;
const SNAPSHOT_TTL_MS = 5000;

export function projectSnapshot(cwd: string, maxAgeMs = SNAPSHOT_TTL_MS): ProjectSnapshot {
  const now = Date.now();
  if (snapshotCache && snapshotCache.cwd === cwd && now - snapshotCache.at < maxAgeMs) {
    return snapshotCache.value;
  }
  const value = buildSnapshot(cwd);
  snapshotCache = { cwd, at: now, value };
  return value;
}

/** Forget the cache (after writing NEXUSCODE.md, or in tests). */
export function clearProjectSnapshotCache(): void {
  snapshotCache = null;
}

function buildSnapshot(cwd: string): ProjectSnapshot {
  const topLevel: string[] = [];
  try {
    for (const entry of readdirSync(cwd, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      topLevel.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
      if (topLevel.length >= 40) break;
    }
  } catch {
    /* unreadable directory */
  }

  let packageManager: ProjectSnapshot['packageManager'] = null;
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) packageManager = 'pnpm';
  else if (existsSync(join(cwd, 'yarn.lock'))) packageManager = 'yarn';
  else if (existsSync(join(cwd, 'bun.lockb')) || existsSync(join(cwd, 'bun.lock'))) packageManager = 'bun';
  else if (existsSync(join(cwd, 'package-lock.json')) || existsSync(join(cwd, 'package.json'))) packageManager = 'npm';

  const hints: string[] = [];
  const markers: Array<[string, string]> = [
    ['package.json', 'Node.js'],
    ['tsconfig.json', 'TypeScript'],
    ['pyproject.toml', 'Python'],
    ['requirements.txt', 'Python'],
    ['Cargo.toml', 'Rust'],
    ['go.mod', 'Go'],
    ['pom.xml', 'Java'],
    ['build.gradle', 'Java/Kotlin'],
    ['composer.json', 'PHP'],
    ['Gemfile', 'Ruby'],
    ['Dockerfile', 'Docker'],
  ];
  for (const [file, label] of markers) {
    if (existsSync(join(cwd, file)) && !hints.includes(label)) hints.push(label);
  }

  return { cwd, git: null, memory: findMemoryFiles(cwd), topLevel, packageManager, languageHints: hints };
}

export async function projectSnapshotAsync(cwd: string): Promise<ProjectSnapshot> {
  // Copy so the cached value is never mutated with git state.
  return { ...projectSnapshot(cwd), git: await gitInfo(cwd) };
}

export function describeCwd(cwd: string): string {
  return dirExists(cwd) ? displayPath(process.cwd(), cwd) : cwd;
}
