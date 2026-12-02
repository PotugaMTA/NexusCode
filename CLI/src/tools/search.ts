/** Glob, Grep and LS — fast, dependency-free search tools. */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { findFiles, matchGlob, walkFiles } from '../core/glob.ts';
import { dirExists, displayPath, formatBytes, resolvePath } from '../core/fsutil.ts';
import type { Tool, ToolResult } from './types.ts';

export const globTool: Tool<{ pattern: string; path?: string; limit?: number }> = {
  name: 'Glob',
  description:
    'Find files by glob pattern (**/*.ts, src/**/test*.js). Results are sorted newest first. ' +
    'Use this instead of `find` or `ls -R` when you need paths.',
  category: 'read',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Glob pattern, e.g. "**/*.ts" or "src/**/config.*".' },
      path: { type: 'string', description: 'Directory to search under. Defaults to the project root.' },
      limit: { type: 'number', description: 'Max results (default 100).' },
    },
    required: ['pattern'],
  },
  title: (input) => `Glob ${input.pattern}`,
  async run(ctx, input): Promise<ToolResult> {
    const pattern = String(input.pattern ?? '').trim();
    if (!pattern) return { isError: true, output: 'Empty pattern.', summary: 'empty pattern' };
    const root = resolvePath(ctx.cwd, input.path ?? '.');
    if (!dirExists(root)) return { isError: true, output: `Not a directory: ${input.path}`, summary: 'not found' };
    const limit = Math.max(1, Math.min(500, input.limit ?? 100));
    const files = await findFiles(root, pattern, { limit });
    if (!files.length) {
      return { output: `No files match ${pattern} under ${displayPath(ctx.cwd, root)}.`, summary: 'no matches' };
    }
    const shown = files.slice(0, limit);
    const output = shown
      .map((file) => displayPath(ctx.cwd, join(root, file)))
      .join('\n');
    return {
      output: `${shown.length} file${shown.length === 1 ? '' : 's'} matching ${pattern}:\n${output}`,
      summary: `${shown.length} files`,
      display: { kind: 'search', pattern, matches: shown.length, files: shown.length },
    };
  },
};

interface GrepInput extends Record<string, unknown> {
  pattern: string;
  path?: string;
  glob?: string;
  case_insensitive?: boolean;
  context?: number;
  max_results?: number;
}

const MAX_GREP_FILE = 1_500_000;

export const grepTool: Tool<GrepInput> = {
  name: 'Grep',
  description:
    'Search file contents with a regular expression. Returns path:line matches, optionally with context lines. ' +
    'Use the glob parameter to narrow the file set (e.g. "*.ts"). Skips node_modules and .git.',
  category: 'read',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'JavaScript regular expression.' },
      path: { type: 'string', description: 'File or directory to search. Defaults to the project root.' },
      glob: { type: 'string', description: 'Only search files matching this glob, e.g. "*.tsx".' },
      case_insensitive: { type: 'boolean', description: 'Case-insensitive match. Default false.' },
      context: { type: 'number', description: 'Lines of context before and after each match (0-5). Default 0.' },
      max_results: { type: 'number', description: 'Maximum matches returned. Default 200.' },
    },
    required: ['pattern'],
  },
  title: (input) => `Grep ${input.pattern}`,
  async run(ctx, input): Promise<ToolResult> {
    const source = String(input.pattern ?? '');
    if (!source) return { isError: true, output: 'Empty pattern.', summary: 'empty pattern' };
    let regex: RegExp;
    try {
      regex = new RegExp(source, input.case_insensitive ? 'im' : 'm');
    } catch (error) {
      return { isError: true, output: `Invalid regular expression: ${(error as Error).message}`, summary: 'bad regex' };
    }

    const root = resolvePath(ctx.cwd, input.path ?? '.');
    const context = Math.max(0, Math.min(5, Math.floor(input.context ?? 0)));
    const maxResults = Math.max(1, Math.min(1000, input.max_results ?? 200));
    const files: string[] = [];

    try {
      const stat = await fs.stat(root);
      if (stat.isFile()) files.push(root);
    } catch {
      return { isError: true, output: `Path not found: ${input.path ?? '.'}`, summary: 'not found' };
    }
    if (!files.length) {
      for await (const file of walkFiles(root, { maxFiles: 8000 })) {
        if (input.glob && !matchGlob(input.glob, file)) continue;
        files.push(join(root, file));
      }
    }
    if (!files.length) return { output: 'No files to search.', summary: 'no files' };

    const out: string[] = [];
    let matches = 0;
    let searched = 0;
    let truncated = false;
    const filesWithMatches = new Set<string>();

    for (const file of files) {
      let text: string;
      try {
        const stat = await fs.stat(file);
        if (stat.size > MAX_GREP_FILE) continue;
        const buffer = await fs.readFile(file);
        if (buffer.includes(0)) continue;
        text = buffer.toString('utf8');
      } catch {
        continue;
      }
      searched += 1;
      const lines = text.split('\n');
      const rel = displayPath(ctx.cwd, file);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        regex.lastIndex = 0;
        if (!regex.test(line)) continue;
        matches += 1;
        filesWithMatches.add(rel);
        const from = Math.max(0, i - context);
        const to = Math.min(lines.length - 1, i + context);
        for (let j = from; j <= to; j += 1) {
          const prefix = j === i ? ':' : '-';
          out.push(`${rel}${prefix}${j + 1}${prefix} ${lines[j]!.slice(0, 400)}`);
        }
        if (matches >= maxResults) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }

    if (!matches) {
      return { output: `No matches for /${source}/ in ${searched} files.`, summary: 'no matches' };
    }
    const header = `${matches}${truncated ? '+' : ''} match${matches === 1 ? '' : 'es'} in ${filesWithMatches.size} files`;
    return {
      output: `${header}\n${out.join('\n')}`,
      summary: header,
      display: { kind: 'search', pattern: source, matches, files: filesWithMatches.size },
    };
  },
};

interface LsEntry {
  name: string;
  dir: boolean;
  size?: number;
}

export const lsTool: Tool<{ path?: string; depth?: number; limit?: number }> = {
  name: 'LS',
  description:
    'List a directory as a compact tree with file sizes. Useful for orientation at the start of a task.',
  category: 'read',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Directory to list. Defaults to the project root.' },
      depth: { type: 'number', description: 'Recursion depth, 1-3. Default 2.' },
      limit: { type: 'number', description: 'Maximum entries. Default 200.' },
    },
  },
  title: (input) => `LS ${input.path ?? '.'}`,
  async run(ctx, input): Promise<ToolResult> {
    const root = resolvePath(ctx.cwd, input.path ?? '.');
    if (!dirExists(root)) return { isError: true, output: `Not a directory: ${input.path ?? '.'}`, summary: 'not found' };
    const depth = Math.max(1, Math.min(3, Math.floor(input.depth ?? 2)));
    const limit = Math.max(1, Math.min(1000, Math.floor(input.limit ?? 200)));
    const lines: string[] = [displayPath(ctx.cwd, root) + '/'];
    let count = 0;
    let truncated = false;

    const walk = async (dir: string, prefix: string, level: number): Promise<void> => {
      if (level > depth || truncated) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      const visible = entries.filter((e) => e.name !== '.git' && e.name !== 'node_modules');
      for (const [index, entry] of visible.entries()) {
        if (count >= limit) {
          truncated = true;
          return;
        }
        const last = index === visible.length - 1;
        const branch = last ? '└─ ' : '├─ ';
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          lines.push(`${prefix}${branch}${entry.name}/`);
          count += 1;
          await walk(full, prefix + (last ? '   ' : '│  '), level + 1);
        } else if (entry.isFile()) {
          let size = '';
          try {
            size = formatBytes((await fs.stat(full)).size);
          } catch {
            size = '';
          }
          lines.push(`${prefix}${branch}${entry.name}${size ? `  ${size}` : ''}`);
          count += 1;
        }
      }
    };

    await walk(root, '', 1);
    if (count === 0) return { output: `${displayPath(ctx.cwd, root)} is empty.`, summary: 'empty' };
    const output = lines.join('\n') + (truncated ? `\n… (truncated at ${limit} entries)` : '');
    return {
      output,
      summary: `${count} entries`,
      display: { kind: 'text', lines: lines.slice(0, 4) },
    };
  },
};
