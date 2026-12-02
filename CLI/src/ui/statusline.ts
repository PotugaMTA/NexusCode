/** One-line status bar under the prompt, plus small primitives used across the UI. */
import { createPainter, theme, stringWidth } from './theme.ts';
import { truncate, tilde } from './layout.ts';

const P = createPainter();

export interface StatusInfo {
  model: string;
  provider: string;
  cwd: string;
  home: string;
  branch?: string;
  dirty?: number;
  tokens?: number;
  cost?: number;
  mode: string;
  width: number;
}

const SEP = '  ';

export function renderStatusline(info: StatusInfo): string {
  const c = theme().colors;
  const segments: string[] = [];

  if (info.mode && info.mode !== 'ask') {
    segments.push(P.fg(c.warn)(`◈ ${info.mode}`));
  }
  segments.push(P.fg(c.primary)(info.model));
  if (info.provider) segments.push(P.fg(c.dim)(info.provider));
  const shortCwd = tilde(info.cwd, info.home);
  segments.push(P.fg(c.muted)(shortCwd));
  if (info.branch) {
    const dirty = info.dirty ? P.fg(c.warn)(`*${info.dirty}`) : '';
    segments.push(P.fg(c.info)('⑂ ') + P.fg(c.muted)(info.branch) + dirty);
  }
  const meta: string[] = [];
  if (info.tokens) meta.push(`${formatTokens(info.tokens)}`);
  if (info.cost) meta.push(`$${info.cost.toFixed(info.cost < 0.1 ? 3 : 2)}`);
  if (meta.length) segments.push(P.fg(c.dim)(meta.join(' · ')));

  let text = segments.join(P.fg(c.border)(SEP));
  if (stringWidth(text) > info.width) {
    text = truncate(text, info.width);
  }
  return text;
}

export function formatTokens(n: number): string {
  if (n < 1000) return `${n} tok`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k tok`;
  return `${(n / 1_000_000).toFixed(2)}M tok`;
}

/** `●` used for assistant turns, coloured on a gradient. */
export function bullet(): string {
  return P.gradient('●', [theme().colors.gradient[1], theme().colors.gradient[2]]);
}

export function toolBullet(): string {
  return P.fg(theme().colors.primaryDim)('⏺');
}

export function branchMark(): string {
  return P.fg(theme().colors.border)('⎿');
}

export function hint(text: string): string {
  return P.fg(theme().colors.dim)(text);
}

export function warnLine(text: string): string {
  return `  ${P.fg(theme().colors.warn)('▲')} ${P.fg(theme().colors.text)(text)}`;
}

export function errorLine(text: string): string {
  return `  ${P.fg(theme().colors.error)('×')} ${P.fg(theme().colors.text)(text)}`;
}

export function successLine(text: string): string {
  return `  ${P.fg(theme().colors.success)('✓')} ${P.fg(theme().colors.text)(text)}`;
}

export function infoLine(text: string): string {
  return `  ${P.fg(theme().colors.info)('›')} ${P.fg(theme().colors.text)(text)}`;
}
