/** Small text-layout toolkit: ANSI-aware wrapping, padding, boxes and rules. */
import { stringWidth, stripAnsi } from './theme.ts';

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function truncate(text: string, width: number, ellipsis = '…'): string {
  if (width <= 0) return '';
  if (stringWidth(text) <= width) return text;
  const target = width - stringWidth(ellipsis);
  if (target <= 0) return ellipsis.slice(0, width);
  let out = '';
  let used = 0;
  // Walk grapheme-ish chunks so ANSI sequences survive.
  for (const part of text.split(/(\x1b\[[0-9;?]*[ -/]*[@-~])/)) {
    if (ANSI.test(part)) {
      out += part;
      ANSI.lastIndex = 0;
      continue;
    }
    for (const ch of part) {
      const w = stringWidth(ch);
      if (used + w > target) return `${out}\x1b[0m${ellipsis}`;
      out += ch;
      used += w;
    }
  }
  return `${out}\x1b[0m${ellipsis}`;
}

export function padEnd(text: string, width: number): string {
  const diff = width - stringWidth(text);
  return diff > 0 ? text + ' '.repeat(diff) : text;
}

export function padStart(text: string, width: number): string {
  const diff = width - stringWidth(text);
  return diff > 0 ? ' '.repeat(diff) + text : text;
}

export function center(text: string, width: number): string {
  const diff = width - stringWidth(text);
  if (diff <= 0) return text;
  const left = Math.floor(diff / 2);
  return ' '.repeat(left) + text + ' '.repeat(diff - left);
}

/**
 * Word-wrap text that may contain ANSI sequences, preserving existing hard
 * newlines. Indentation on the first line is repeated on continuation lines.
 */
export function wrap(text: string, width: number, indent = ''): string[] {
  const max = Math.max(10, width);
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (stringWidth(rawLine) <= max) {
      out.push(rawLine);
      continue;
    }
    const words = rawLine.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      if (stringWidth(word) > max) {
        // Break long tokens (URLs, paths) by character.
        if (line.trim() !== '') {
          out.push(line.replace(/\s+$/, ''));
          line = '';
        }
        let remaining = stripAnsi(word);
        while (stringWidth(remaining) > max) {
          out.push(remaining.slice(0, max));
          remaining = remaining.slice(max);
        }
        line = remaining;
        continue;
      }
      if (stringWidth(line + word) > max && line.trim() !== '') {
        out.push(line.replace(/\s+$/, ''));
        line = stringWidth(word.trim()) === 0 ? '' : word.replace(/^\s+/, '');
      } else {
        line += word;
      }
    }
    if (line.trim() !== '') out.push(line.replace(/\s+$/, ''));
  }
  return out.length ? out : [''];
}

export interface BoxOptions {
  title?: string;
  titleRight?: string;
  width?: number;
  padding?: number;
  borderColor?: (s: string) => string;
  titleColor?: (s: string) => string;
  dimBorder?: (s: string) => string;
  /** Draw a hairline under the title row (like Claude Code's welcome box). */
  ruleUnderTitle?: boolean;
  rounded?: boolean;
  /** Left margin applied to every line (kept out of the width). */
  margin?: number;
}

/**
 * Rounded box around already-coloured lines. Width is the outer width in
 * columns; content is padded to fill so the right border lines up.
 */
export function box(lines: string[], opts: BoxOptions = {}): string[] {
  const pad = opts.padding ?? 1;
  const content = lines.length ? lines : [''];
  const inner = Math.max(
    20,
    (opts.width ?? 0) - 2 - pad * 2,
    Math.max(...content.map((l) => stringWidth(l))) + 0,
  );
  const width = Math.max(opts.width ?? 0, inner + 2 + pad * 2);
  const border = opts.borderColor ?? ((s: string) => s);
  const dimBorder = opts.dimBorder ?? border;
  const rounded = opts.rounded !== false;
  const tl = rounded ? '╭' : '┌';
  const tr = rounded ? '╮' : '┐';
  const bl = rounded ? '╰' : '└';
  const br = rounded ? '╯' : '┘';

  const title = opts.title;
  const capWidth = Math.max(0, width - 2);
  let top: string;
  if (title) {
    const decorated = ` ${title} `;
    const tw = stringWidth(decorated);
    const rightText = opts.titleRight ? ` ${opts.titleRight} ` : '';
    const rw = stringWidth(rightText);
    const left = 2;
    const fill = Math.max(0, capWidth - left - tw - rw - 1);
    top =
      border(tl + '─'.repeat(left)) +
      (opts.titleColor ?? border)(decorated) +
      border('─'.repeat(fill)) +
      (rightText ? (opts.titleColor ?? border)(rightText) : '') +
      border('─' + tr);
  } else {
    top = border(tl + '─'.repeat(capWidth) + tr);
  }

  const margin = ' '.repeat(opts.margin ?? 0);
  const rows: string[] = [margin + top];
  if (title && opts.ruleUnderTitle) {
    rows.push(margin + dimBorder('├' + '─'.repeat(capWidth) + '┤'));
  }
  for (const line of content) {
    rows.push(margin + border('│') + ' '.repeat(pad) + padEnd(line, inner) + ' '.repeat(pad) + border('│'));
  }
  rows.push(margin + border(bl + '─'.repeat(capWidth) + br));
  return rows;
}

export function rule(width: number, char = '─'): string {
  return char.repeat(Math.max(0, width));
}

/** Turn absolute paths into ~/... for display, with forward slashes. */
export function tilde(path: string, home: string): string {
  if (!home) return path.split('\\').join('/');
  if (path === home) return '~';
  if (path.startsWith(home + '/') || path.startsWith(home + '\\')) {
    return `~${path.slice(home.length)}`.split('\\').join('/');
  }
  return path.split('\\').join('/');
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  return `${count} ${count === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

export function timeAgo(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}
