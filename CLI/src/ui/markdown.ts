/**
 * Streaming markdown renderer for the terminal.
 *
 * Designed for token-by-token delivery: complete lines are rendered as they
 * arrive, and long paragraphs are soft-wrapped once the buffer exceeds the
 * terminal width so text never appears to stall.
 */
import { createPainter, theme } from './theme.ts';
import { highlight } from './highlight.ts';
import { stringWidth, stripAnsi } from './theme.ts';
import { wrap } from './layout.ts';

const P = createPainter();

export interface MarkdownOptions {
  width: number;
  /** Prefix for the first line (e.g. the assistant bullet). */
  firstPrefix?: string;
  /** Prefix for continuation lines. */
  prefix?: string;
  indent?: number;
}

interface Segment {
  text: string;
  style?: 'bold' | 'italic' | 'code' | 'dim' | 'link';
  href?: string;
}

/** Inline markdown -> styled text (per line). */
export function renderInline(input: string): string {
  const c = theme().colors;
  const segments: Segment[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*\n]+\*|_[^_\n]+_)/g;
  let last = 0;
  for (const m of input.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) segments.push({ text: input.slice(last, i) });
    const tok = m[0];
    if (tok.startsWith('**') || tok.startsWith('__')) segments.push({ text: tok.slice(2, -2), style: 'bold' });
    else if (tok.startsWith('`')) segments.push({ text: tok.slice(1, -1), style: 'code' });
    else if (tok.startsWith('[')) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (link) segments.push({ text: link[1]!, style: 'link', href: link[2]! });
      else segments.push({ text: tok });
    } else segments.push({ text: tok.slice(1, -1), style: 'italic' });
    last = i + tok.length;
  }
  if (last < input.length) segments.push({ text: input.slice(last) });

  return segments
    .map((s) => {
      switch (s.style) {
        case 'bold':
          return P.bold(P.fg(c.text)(s.text));
        case 'italic':
          return P.italic(P.fg(c.muted)(s.text));
        case 'code':
          return P.fg(c.accent)(s.text);
        case 'link':
          return P.fg(c.info)(s.text) + (s.href ? P.dim(` (${s.href})`) : '');
        default:
          return s.text;
      }
    })
    .join('');
}

export class MarkdownStream {
  private buffer = '';
  private inCode = false;
  private codeLang = '';
  private codeLines = 0;
  private started = false;
  private wroteFirst = false;
  private opts: Required<MarkdownOptions>;

  private write: (s: string) => void;

  constructor(
    write: (s: string) => void,
    opts: MarkdownOptions,
  ) {
    this.write = write;
    this.opts = {
      width: opts.width,
      firstPrefix: opts.firstPrefix ?? '',
      prefix: opts.prefix ?? '',
      indent: opts.indent ?? 0,
    };
  }

  private emitLine(content: string, blank = false): void {
    let prefix: string;
    if (!this.wroteFirst) {
      prefix = this.opts.firstPrefix;
    } else {
      prefix = this.opts.prefix;
    }
    this.wroteFirst = true;
    if (blank && content === '') {
      this.write(`${prefix}\n`);
      return;
    }
    this.write(`${prefix}${content}\n`);
  }

  push(chunk: string): void {
    this.buffer += chunk;
    this.drain(false);
  }

  private drain(force: boolean): void {
    for (;;) {
      const nl = this.buffer.indexOf('\n');
      if (nl >= 0) {
        const line = this.buffer.slice(0, nl);
        this.buffer = this.buffer.slice(nl + 1);
        this.renderLine(line);
        continue;
      }
      // No newline yet: flush a full visual line so long paragraphs stream.
      const available = Math.max(20, this.opts.width - stringWidth(this.opts.prefix));
      if (this.buffer.length > available) {
        // Break at the last space so words are never split across flushes.
        const cut = this.buffer.lastIndexOf(' ', available);
        const boundary = cut > 0 ? cut : available;
        const line = this.buffer.slice(0, boundary);
        this.buffer = this.buffer.slice(boundary).replace(/^ /, '');
        this.renderLine(line);
        continue;
      }
      if (force && this.buffer.length) {
        const rest = this.buffer;
        this.buffer = '';
        this.renderLine(rest);
      }
      return;
    }
  }

  private renderLine(rawLine: string): void {
    const c = theme().colors;
    const line = rawLine.replace(/\s+$/, '');

    // Code fences.
    if (/^\s*```/.test(line)) {
      if (!this.inCode) {
        this.inCode = true;
        this.codeLang = line.replace(/^\s*```/, '').trim();
        this.codeLines = 0;
        const label = this.codeLang || 'code';
        this.emitLine(P.dim(`┊ ${label}`));
      } else {
        this.inCode = false;
        this.codeLang = '';
        this.emitLine(P.dim(`┊`));
      }
      return;
    }

    if (this.inCode) {
      this.codeLines += 1;
      const gutter = P.fg(c.dim)('│ ');
      const body = highlight(line, this.codeLang);
      this.emitLine(gutter + body);
      return;
    }

    if (line === '') {
      this.emitLine('');
      return;
    }

    // Setext-ish separators.
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      this.emitLine(P.fg(c.border)('─'.repeat(Math.min(this.opts.width, 48))));
      return;
    }

    // Headings.
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const text = renderInline(heading[2]!);
      if (level === 1) this.emitLine(P.bold(P.gradient(heading[2]!)));
      else if (level === 2) this.emitLine(P.bold(P.fg(c.text)(text)));
      else this.emitLine(P.bold(P.fg(c.muted)(text)));
      return;
    }

    // Blockquotes.
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      this.emitLine(P.fg(c.dim)('│ ') + P.italic(P.fg(c.muted)(renderInline(quote[1]!))));
      return;
    }

    // Lists, keeping their indentation.
    const list = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (list) {
      const indent = ' '.repeat(Math.min(12, list[1]!.length));
      const bullet = /^\d/.test(list[2]!) ? P.fg(c.primary)(`${list[2]} `) : P.fg(c.primary)('• ');
      const bodyWidth = this.opts.width - stringWidth(indent) - 2;
      const rendered = wrap(renderInline(list[3]!), bodyWidth).join(`\n${this.opts.prefix}${indent}  `);
      this.emitLine(indent + bullet + rendered);
      return;
    }

    // Tables: keep them aligned, tint the header row and separators.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) {
        this.emitLine(P.fg(c.border)(renderInline(line)));
      } else {
        this.emitLine(P.fg(c.text)(renderInline(line)));
      }
      return;
    }

    // Paragraph text, soft-wrapped to the available width.
    const available = Math.max(10, this.opts.width - stringWidth(this.opts.prefix));
    const wrapped = wrap(line, available);
    for (let i = 0; i < wrapped.length; i += 1) {
      const piece = wrapped[i]!;
      this.emitLine(renderInline(piece));
    }
  }

  end(): void {
    this.drain(true);
    if (this.inCode) {
      this.emitLine(P.dim('┊'));
      this.inCode = false;
    }
  }
}

/** Render a complete markdown string (used by --print and transcript export). */
export function renderMarkdown(text: string, width: number, prefix = ''): string {
  const parts: string[] = [];
  const stream = new MarkdownStream((s) => parts.push(s), { width, prefix });
  stream.push(text);
  stream.end();
  const joined = parts.join('');
  return joined.endsWith('\n') ? joined.slice(0, -1) : joined;
}

export { stripAnsi };
