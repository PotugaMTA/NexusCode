/** Minimal `---` frontmatter reader shared by slash commands and agent files. */
export interface Frontmatter {
  /** Lower-cased keys, trimmed values, surrounding quotes removed. */
  meta: Record<string, string>;
  body: string;
}

export function parseFrontmatter(raw: string): Frontmatter {
  const text = raw.replace(/^\uFEFF/, '');
  if (!text.startsWith('---')) return { meta: {}, body: text };
  const headerEnd = text.indexOf('\n---', 3);
  if (headerEnd === -1) return { meta: {}, body: text };
  const header = text.slice(text.indexOf('\n') + 1, headerEnd);
  const bodyStart = text.indexOf('\n', headerEnd + 1);
  const body = bodyStart === -1 ? '' : text.slice(bodyStart + 1);
  const meta: Record<string, string> = {};
  for (const line of header.split(/\r?\n/)) {
    const match = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    meta[match[1]!.toLowerCase()] = match[2]!.trim().replace(/^["'](.*)["']$/, '$1');
  }
  return { meta, body };
}

/** `a, b, c` or `[a, b]` → `['a', 'b', 'c']`. */
export function listValue(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .replace(/^\[(.*)\]$/, '$1')
    .split(',')
    .map((item) => item.trim().replace(/^["'](.*)["']$/, '$1'))
    .filter(Boolean);
}
