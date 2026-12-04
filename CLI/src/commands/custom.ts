/**
 * Custom slash commands.
 *
 * Every Markdown file in `.nexuscode/commands/` (project) or
 * `<state>/commands/` (user, default `~/.nexuscode/commands/`) becomes a slash
 * command. The body is expanded into a normal prompt, so a command can carry
 * instructions, examples and `@file` references without any code.
 *
 *   ---
 *   description: Review the staged diff
 *   argument-hint: [path]
 *   ---
 *   Review $ARGUMENTS for bugs. Use Read before Edit.
 *
 * Subdirectories namespace the command: `git/commit.md` → `/git:commit`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { paths } from '../core/paths.ts';
import { parseFrontmatter } from '../core/frontmatter.ts';
import type { SlashCommand } from './index.ts';

const MAX_BYTES = 64_000;
const MAX_FILES = 100;
const MAX_DEPTH = 3;
const CACHE_TTL_MS = 2000;

export interface CustomCommand {
  name: string;
  description: string;
  argumentHint?: string;
  body: string;
  path: string;
  source: 'project' | 'user';
}

/** Both places commands are read from, nearest first. */
export function customCommandDirs(cwd: string): Array<{ dir: string; source: CustomCommand['source'] }> {
  return [
    { dir: join(cwd, '.nexuscode', 'commands'), source: 'project' },
    { dir: join(paths.root(), 'commands'), source: 'user' },
  ];
}

/** Split `---` frontmatter from the prompt body. Missing frontmatter is fine. */
export function parseCommandMarkdown(raw: string): { meta: Record<string, string>; body: string } {
  return parseFrontmatter(raw);
}

/** Turn a file path into `dir:name`, or null when it cannot be a command. */
export function commandNameFor(relativePath: string): string | null {
  const clean = relativePath
    .replace(/\\/g, '/')
    .replace(/\.md$/i, '')
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join(':')
    .toLowerCase();
  if (!clean) return null;
  return /^[a-z0-9][a-z0-9_:-]*$/.test(clean) ? clean : null;
}

function collectFiles(dir: string, base = '', out: Array<{ relativePath: string; path: string }>, depth = 0): void {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) return;
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    const relativePath = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectFiles(path, relativePath, out, depth + 1);
    } else if (/\.md$/i.test(entry.name)) {
      out.push({ relativePath, path });
    }
  }
}

let cache: { cwd: string; at: number; value: CustomCommand[] } | null = null;

/** Load project and user commands. Cached briefly because completion re-reads it. */
export function loadCustomCommands(cwd: string, maxAgeMs = CACHE_TTL_MS): CustomCommand[] {
  const now = Date.now();
  if (cache && cache.cwd === cwd && now - cache.at < maxAgeMs) return cache.value;
  const found: CustomCommand[] = [];
  const seen = new Set<string>();
  for (const { dir, source } of customCommandDirs(cwd)) {
    if (!existsSync(dir)) continue;
    const files: Array<{ relativePath: string; path: string }> = [];
    collectFiles(dir, '', files);
    for (const file of files) {
      const name = commandNameFor(file.relativePath);
      if (!name || seen.has(name)) continue;
      try {
        if (statSync(file.path).size > MAX_BYTES) continue;
        const { meta, body } = parseCommandMarkdown(readFileSync(file.path, 'utf8'));
        if (!body.trim()) continue;
        seen.add(name);
        found.push({
          name,
          description: meta['description'] || `Custom command · ${relative(cwd, file.path).replace(/\\/g, '/')}`,
          ...(meta['argument-hint'] ? { argumentHint: meta['argument-hint'] } : {}),
          body,
          path: file.path,
          source,
        });
      } catch {
        /* unreadable command file */
      }
    }
  }
  cache = { cwd, at: now, value: found };
  return found;
}

export function clearCustomCommandCache(): void {
  cache = null;
}

/** Split arguments the way a shell would, honouring simple quotes. */
export function splitCommandArgs(input: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of input.matchAll(re)) out.push(match[1] ?? match[2] ?? match[3] ?? '');
  return out;
}

/**
 * Replace `$ARGUMENTS`/`{{args}}` and `$1`…`$9` in a command body. When the
 * body has no placeholder the raw arguments are appended, so `/fix src/a.ts`
 * always reaches the model.
 */
export function expandCommand(template: string, rawArgs: string): string {
  const args = splitCommandArgs(rawArgs);
  let usedPlaceholder = false;
  let text = template.replace(/\{\{args\}\}|\$ARGUMENTS\b|\$([1-9])\b/g, (_match, digit: string | undefined) => {
    usedPlaceholder = true;
    return digit ? args[Number(digit) - 1] ?? '' : rawArgs;
  });
  const trimmedArgs = rawArgs.trim();
  if (!usedPlaceholder && trimmedArgs) text = `${text.replace(/\s+$/, '')}\n\n${trimmedArgs}`;
  return text;
}

export function customSlashCommands(cwd: string): SlashCommand[] {
  return loadCustomCommands(cwd).map((command) => ({
    name: command.name,
    summary: command.description,
    ...(command.argumentHint ? { usage: command.argumentHint } : {}),
    source: command.source,
    run: async (host, args) => {
      const prompt = expandCommand(command.body, args.join(' ').trim()).trim();
      if (!prompt) {
        host.ui.error(`/${command.name} has an empty body. Edit ${command.path}.`);
        return 'continue';
      }
      await host.runPrompt(prompt);
      return 'continue';
    },
  }));
}
