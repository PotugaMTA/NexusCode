/** Tiny syntax highlighter for terminal output. No dependencies. */
import { createPainter, theme } from './theme.ts';

const P = createPainter();

const KEYWORDS: Record<string, string[]> = {
  ts: ['abstract', 'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'declare', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'keyof', 'let', 'new', 'null', 'of', 'private', 'protected', 'public', 'readonly', 'return', 'set', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while', 'yield', 'satisfies', 'infer', 'never', 'unknown'],
  py: ['and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield', 'match', 'case'],
  sh: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'return', 'local', 'export', 'echo', 'cd', 'sudo', 'source', 'exit', 'set', 'trap', 'until'],
  go: ['break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select', 'struct', 'switch', 'type', 'var', 'nil', 'true', 'false'],
  rust: ['as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'Some', 'None', 'Ok', 'Err'],
  json: ['true', 'false', 'null'],
  sql: ['select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create', 'table', 'alter', 'drop', 'join', 'left', 'right', 'inner', 'outer', 'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'as', 'and', 'or', 'not', 'null', 'primary', 'key', 'foreign', 'references', 'index'],
};

const ALIASES: Record<string, string> = {
  typescript: 'ts', tsx: 'ts', jsx: 'ts', javascript: 'ts', js: 'ts', mjs: 'ts', cjs: 'ts',
  python: 'py', py3: 'py', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', powershell: 'sh', ps1: 'sh', pwsh: 'sh',
  golang: 'go', rs: 'rust', jsonc: 'json', yml: 'yaml', md: 'markdown',
};

function family(lang: string): string {
  const l = lang.toLowerCase().trim();
  return ALIASES[l] ?? l;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface Token {
  text: string;
  cls: 'plain' | 'string' | 'comment' | 'number' | 'keyword' | 'fn' | 'type' | 'punct';
}

const TS_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b0x[\da-fA-F]+\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?/g;
const PY_RE = /(#[^\n]*)|(""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(\b0x[\da-fA-F]+\b|\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)(\s*\()?/g;
const SH_RE = /(#[^\n]*)|("(?:[^"\\\n]|\\.)*"|'[^'\n]*')|(\b\d+\b)|(^|\s)([A-Za-z_][\w-]*)(?=\s|$)/g;
const JSON_RE = /("(?:[^"\\]|\\.)*")(\s*:)?|(\b-?\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|(\btrue\b|\bfalse\b|\bnull\b)/g;

/** Colour one line of code for a fenced block language. */
export function highlight(line: string, lang: string): string {
  const c = theme().colors;
  const fam = family(lang);

  if (fam === 'markdown' || fam === 'md' || fam === 'text' || fam === 'txt' || fam === '') {
    return line;
  }
  if (fam === 'diff') {
    if (line.startsWith('+')) return P.fg(c.success)(line);
    if (line.startsWith('-')) return P.fg(c.error)(line);
    if (line.startsWith('@@')) return P.fg(c.info)(line);
    return line;
  }
  if (fam === 'json') {
    return renderTokens(tokenizeJson(line), c);
  }

  const re = fam === 'py' ? PY_RE : fam === 'sh' ? SH_RE : fam === 'go' || fam === 'rust' ? TS_RE : TS_RE;
  const keywords = new Set(KEYWORDS[fam] ?? KEYWORDS.ts!);
  const tokens: Token[] = [];
  let last = 0;

  for (const match of line.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push({ text: line.slice(last, index), cls: 'plain' });
    const [full, comment, str, num, word, call] = match;
    if (comment) tokens.push({ text: comment, cls: 'comment' });
    else if (str) tokens.push({ text: str, cls: 'string' });
    else if (num) tokens.push({ text: num, cls: 'number' });
    else if (word) {
      if (keywords.has(word)) tokens.push({ text: word, cls: 'keyword' });
      else if (call) tokens.push({ text: word, cls: 'fn' });
      else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) tokens.push({ text: word, cls: 'type' });
      else tokens.push({ text: word, cls: 'plain' });
      if (call) tokens.push({ text: call, cls: 'punct' });
    } else tokens.push({ text: full, cls: 'plain' });
    last = index + full.length;
  }
  if (last < line.length) tokens.push({ text: line.slice(last), cls: 'plain' });
  return renderTokens(tokens, c);
}

function tokenizeJson(line: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const m of line.matchAll(JSON_RE)) {
    const index = m.index ?? 0;
    if (index > last) tokens.push({ text: line.slice(last, index), cls: 'plain' });
    const [full, str, colon, num, lit] = m;
    if (str) tokens.push({ text: str, cls: colon ? 'type' : 'string' });
    else if (colon) tokens.push({ text: colon, cls: 'punct' });
    else if (num) tokens.push({ text: num, cls: 'number' });
    else if (lit) tokens.push({ text: lit, cls: 'keyword' });
    else tokens.push({ text: full, cls: 'plain' });
    last = index + full.length;
  }
  if (last < line.length) tokens.push({ text: line.slice(last), cls: 'plain' });
  return tokens;
}

function renderTokens(tokens: Token[], c: ReturnType<typeof theme>['colors']): string {
  return tokens
    .map((t) => {
      switch (t.cls) {
        case 'string':
          return P.fg(c.string)(t.text);
        case 'comment':
          return P.fg(c.comment)(t.text);
        case 'number':
          return P.fg(c.number)(t.text);
        case 'keyword':
          return P.fg(c.keyword)(t.text);
        case 'fn':
          return P.fg(c.fn)(t.text);
        case 'type':
          return P.fg(c.type)(t.text);
        default:
          return t.text;
      }
    })
    .join('');
}

/** Heuristic: can this line plausibly be code? Used for inline `code` colouring. */
export function looksLikeCode(text: string): boolean {
  return /[{}();=<>]|^\s*\w+\(|::|=>/.test(text);
}

/** Language hint from a file extension. */
export function langFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'ts', tsx: 'ts', js: 'ts', jsx: 'ts', mjs: 'ts', cjs: 'ts',
    py: 'py', rb: 'py', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
    json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'toml', md: 'markdown',
    sh: 'sh', bash: 'sh', zsh: 'sh', ps1: 'sh', sql: 'sql', css: 'css',
    html: 'html', xml: 'html', svg: 'html',
  };
  return map[ext] ?? '';
}

export { escapeRe };
