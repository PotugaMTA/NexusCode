/**
 * Subagents defined by files.
 *
 * `.nexuscode/agents/*.md` (project) and `~/.nexuscode/agents/*.md` (user) each
 * describe one subagent. The body is appended to the subagent's system prompt;
 * frontmatter picks a name, a description, and optionally the tools and model
 * the subagent may use.
 *
 *   ---
 *   name: reviewer
 *   description: Reviews a diff for bugs and missing tests
 *   tools: Read, Grep, Glob
 *   model: claude-sonnet-4-5
 *   ---
 *   You review changes. Read the affected files before judging them.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listValue, parseFrontmatter } from './frontmatter.ts';
import { paths } from './paths.ts';

const MAX_BYTES = 64_000;
const MAX_FILES = 50;
const CACHE_TTL_MS = 2000;

export interface AgentFile {
  name: string;
  description: string;
  /** Tool allow-list; empty means every tool the session has. */
  tools: string[];
  /** Model override for the subagent, e.g. a cheaper model for exploration. */
  model?: string;
  /** The agent's instructions. */
  body: string;
  path: string;
  source: 'project' | 'user';
}

const NAME_RE = /^[a-z][a-z0-9_-]{0,63}$/;

export function agentDirs(cwd: string): Array<{ dir: string; source: AgentFile['source'] }> {
  return [
    { dir: join(cwd, '.nexuscode', 'agents'), source: 'project' },
    { dir: join(paths.root(), 'agents'), source: 'user' },
  ];
}

/** A name the model can pass to `Task` as `subagent_type`. */
export function normalizeAgentName(value: string | undefined, fallback: string): string | null {
  const raw = (value ?? '').trim() || fallback;
  const candidate = raw.trim().toLowerCase().replace(/\s+/g, '-');
  return NAME_RE.test(candidate) ? candidate : null;
}

let cache: { cwd: string; at: number; value: AgentFile[] } | null = null;

/** Project agents first; a project agent shadows a user agent with the same name. */
export function loadAgentFiles(cwd: string, maxAgeMs = CACHE_TTL_MS): AgentFile[] {
  const now = Date.now();
  if (cache && cache.cwd === cwd && now - cache.at < maxAgeMs) return cache.value;
  const found: AgentFile[] = [];
  const seen = new Set<string>();
  for (const { dir, source } of agentDirs(cwd)) {
    if (!existsSync(dir)) continue;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of names) {
      if (found.length >= MAX_FILES) break;
      if (!/\.md$/i.test(file) || file.startsWith('.')) continue;
      const path = join(dir, file);
      const name = normalizeAgentName(undefined, file.replace(/\.md$/i, ''));
      if (!name || seen.has(name)) continue;
      try {
        if (statSync(path).size > MAX_BYTES) continue;
        const { meta, body } = parseFrontmatter(readFileSync(path, 'utf8'));
        if (!body.trim()) continue;
        const declared = normalizeAgentName(meta['name'], name);
        if (!declared || seen.has(declared)) continue;
        seen.add(declared);
        found.push({
          name: declared,
          description: meta['description'] || `Custom agent · ${file}`,
          tools: listValue(meta['tools']),
          ...(meta['model'] ? { model: meta['model'] } : {}),
          body: body.trim(),
          path,
          source,
        });
      } catch {
        /* unreadable agent file */
      }
    }
  }
  cache = { cwd, at: now, value: found };
  return found;
}

export function clearAgentFileCache(): void {
  cache = null;
}

export function findAgentFile(cwd: string, name: string): AgentFile | undefined {
  const key = name.trim().toLowerCase();
  return loadAgentFiles(cwd).find((agent) => agent.name === key);
}

/** Apply an agent's tool allow-list; unknown names never grant extra tools. */
export function restrictToolSchemas<T extends { name: string }>(schemas: T[], agent: AgentFile | undefined): T[] {
  if (!agent || !agent.tools.length) return schemas;
  const allowed = new Set(agent.tools.map((name) => name.toLowerCase()));
  const filtered = schemas.filter((tool) => allowed.has(tool.name.toLowerCase()));
  return filtered;
}

/** One line per agent, for the system prompt. */
export function describeAgents(agents: AgentFile[]): string {
  return agents
    .map((agent) => {
      const scope = agent.source === 'project' ? 'project' : 'user';
      return `- \`${agent.name}\` (${scope}) — ${agent.description}`;
    })
    .join('\n');
}
