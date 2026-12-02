/**
 * Permission engine.
 *
 * Four modes keep the decision legible:
 *   plan          read-only tools only
 *   ask           reads are free, everything else asks
 *   accept-edits  reads + file edits are free, commands and network ask
 *   yolo          everything runs (dangerous commands still warn)
 *
 * Rules look like `Bash(npm *)`, `Edit(src/**)`, `WebFetch` and are matched
 * against the tool name plus a subject (path or command).
 */
import type { PermissionMode } from './config.ts';

export interface PermissionRule {
  tool: string;
  matcher?: string;
}

export interface PermissionRequest {
  tool: string;
  category: 'read' | 'edit' | 'execute' | 'net' | 'meta';
  readOnly?: boolean;
  subject?: string;
}

export interface PermissionDecision {
  action: 'allow' | 'ask' | 'deny';
  reason?: string;
}

const RULE_RE = /^([A-Za-z][\w]*)(?:\((.*)\))?$/;

export function parseRule(rule: string): PermissionRule | null {
  const match = RULE_RE.exec(rule.trim());
  if (!match) return null;
  return { tool: match[1]!, ...(match[2] !== undefined ? { matcher: match[2] } : {}) };
}

/** Wildcard matcher for rule subjects: * and ** are greedy, ? is one char. */
export function matchPattern(pattern: string, value: string): boolean {
  if (!pattern) return true;
  const normalizedPattern = pattern.replace(/\\/g, '/');
  const normalizedValue = value.replace(/\\/g, '/');
  const regex = new RegExp(`^${escapeGlob(normalizedPattern)}$`, 'i');
  if (regex.test(normalizedValue)) return true;
  // A bare command prefix like "npm install" should match "npm install express".
  if (!normalizedPattern.includes('*') && !normalizedPattern.includes('?')) {
    return normalizedValue.startsWith(normalizedPattern) &&
      (normalizedValue.length === normalizedPattern.length ||
        /[\s/]/.test(normalizedValue[normalizedPattern.length] ?? ''));
  }
  return false;
}

function escapeGlob(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '.*';
      }
    } else if (ch === '?') out += '.';
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

export function ruleMatches(rule: PermissionRule, tool: string, subject: string): boolean {
  if (rule.tool.toLowerCase() !== tool.toLowerCase()) return false;
  if (rule.matcher === undefined || rule.matcher === '') return true;
  return matchPattern(rule.matcher, subject);
}

/** Only this conservative subset can inherit shell allow rules across shells.
 * Quotes, expansion, escapes, redirection and compound commands need approval.
 * This is deliberately not a shell parser; uncertain syntax fails closed.
 */
export function isSimpleShellCommand(command: string): boolean {
  return command.trim().length > 0 && !/[^A-Za-z0-9_./:=,@+ -]/.test(command);
}

export function evaluate(
  request: PermissionRequest,
  mode: PermissionMode,
  allowRules: string[],
  denyRules: string[],
): PermissionDecision {
  const subject = request.subject ?? '';
  const deny = denyRules
    .map(parseRule)
    .filter((r): r is PermissionRule => r !== null)
    .some((rule) => ruleMatches(rule, request.tool, subject));
  if (deny) {
    return { action: 'deny', reason: 'blocked by a deny rule in your config' };
  }
  if (mode === 'plan' && !request.readOnly) {
    return { action: 'deny', reason: 'plan mode: read-only tools only' };
  }

  if (request.tool === 'Bash' && mode !== 'yolo' && !isSimpleShellCommand(subject)) {
    return { action: 'ask', reason: 'shell syntax requires approval for this invocation' };
  }

  const allowed = allowRules
    .map(parseRule)
    .filter((r): r is PermissionRule => r !== null)
    .some((rule) => ruleMatches(rule, request.tool, subject));
  if (allowed) return { action: 'allow', reason: 'allowed by your rules' };

  if (mode === 'yolo') return { action: 'allow', reason: 'yolo mode' };
  if (request.readOnly) return { action: 'allow', reason: 'read-only' };
  if (mode === 'accept-edits' && request.category === 'edit') {
    return { action: 'allow', reason: 'accept-edits mode' };
  }
  return { action: 'ask' };
}

/** Suggest the narrowest "always allow" rule for a request. */
export function suggestionFor(request: PermissionRequest): string {
  const subject = request.subject ?? '';
  if (request.tool === 'Bash') {
    const first = subject.trim().split(/\s+/)[0] ?? subject;
    return `Bash(${first} *)`;
  }
  if (request.category === 'read' || request.category === 'edit') {
    const dir = subject.includes('/') ? subject.slice(0, subject.lastIndexOf('/') + 1) : '';
    return `${request.tool}(${dir || '*'})`;
  }
  return request.tool;
}

const DANGEROUS: Array<{ re: RegExp; why: string }> = [
  { re: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+(\/|~|\.|\*)/i, why: 'deletes a broad set of files' },
  { re: /\bmkfs(\.\w+)?\b/i, why: 'formats a filesystem' },
  { re: /\bdd\s+if=/i, why: 'writes raw blocks to disk' },
  { re: /:\(\)\s*\{\s*:\|:&\s*\};:/, why: 'fork bomb' },
  { re: /\b(shutdown|reboot|halt)\b/i, why: 'powers off the machine' },
  { re: /\bformat\s+[a-z]:/i, why: 'formats a Windows drive' },
  { re: /\breg\s+delete\b/i, why: 'deletes registry keys' },
  { re: /\bgit\s+push\b.*(--force|-f)\b/i, why: 'force-pushes a branch' },
  { re: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|powershell)/i, why: 'pipes remote code into a shell' },
  { re: /\bchmod\s+(-R\s+)?777\b/i, why: 'makes files world-writable' },
  { re: /\b(auth\.json|\.env)\b.*(>|>>)/i, why: 'overwrites credentials' },
];

export function dangerousCommand(command: string): string | null {
  for (const entry of DANGEROUS) {
    if (entry.re.test(command)) return entry.why;
  }
  return null;
}

export function permissionModeLabel(mode: PermissionMode): string {
  switch (mode) {
    case 'plan':
      return 'plan (read-only)';
    case 'accept-edits':
      return 'accept edits';
    case 'yolo':
      return 'yolo (no prompts)';
    default:
      return 'ask';
  }
}
