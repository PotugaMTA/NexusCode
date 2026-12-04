/**
 * Raw-mode line editor: multi-line input, history, tab completion, bracketed
 * paste. Hand-rolled so the prompt can sit inside NexusCode's own layout.
 */
import { createPainter, theme, stringWidth } from './theme.ts';
import { truncate } from './layout.ts';

const P = createPainter();

export type CompletionResult = { start: number; end: number; options: string[] };
export type Completer = (text: string, cursor: number) => CompletionResult | null;

export interface EditorOptions {
  prompt?: string;
  history?: string[];
  completer?: Completer;
  width?: number;
  /** Rows of input shown before scrolling. */
  maxRows?: number;
  initialText?: string;
  onHistory?: (entry: string) => void;
  onRender?: (lines: string[], cursorRow: number, cursorCol: number) => void;
  onScroll?: (rows: number) => void;
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
}

export type EditorResult =
  | { type: 'submit'; text: string }
  | { type: 'abort' }
  | { type: 'eof' };

type KeyName =
  | 'enter' | 'newline' | 'backspace' | 'delete' | 'left' | 'right' | 'up' | 'down'
  | 'word-left' | 'word-right' | 'page-up' | 'page-down'
  | 'home' | 'end' | 'tab' | 'escape' | 'ctrl-a' | 'ctrl-b' | 'ctrl-c' | 'ctrl-d'
  | 'ctrl-e' | 'ctrl-f' | 'ctrl-k' | 'ctrl-l' | 'ctrl-u' | 'ctrl-w' | 'ctrl-y'
  | 'ctrl-r' | 'unknown';

export interface Key {
  name: KeyName;
  raw: string;
}

/** Parse a raw stdin chunk into key events (handles escape sequences). */
export function parseKeys(chunk: string): Key[] {
  const keys: Key[] = [];
  let i = 0;
  while (i < chunk.length) {
    const rest = chunk.slice(i);
    if (rest.startsWith('\x1b[5~')) { keys.push({ name: 'page-up', raw: '' }); i += 4; continue; }
    if (rest.startsWith('\x1b[6~')) { keys.push({ name: 'page-down', raw: '' }); i += 4; continue; }
    const printable = /^[^\x00-\x1f\x7f]+/.exec(rest);
    if (printable) {
      keys.push({ name: 'unknown', raw: printable[0] });
      i += printable[0].length;
      continue;
    }
    if (rest.startsWith('\x1b[200~')) {
      const end = rest.indexOf('\x1b[201~');
      const text = end >= 0 ? rest.slice(6, end) : rest.slice(6);
      keys.push({ name: 'unknown', raw: text.replace(/\r\n?/g, '\n') });
      i += end >= 0 ? end + 6 : chunk.length;
      continue;
    }
    if (rest.startsWith('\x1b[A') || rest.startsWith('\x1bOA')) { keys.push({ name: 'up', raw: '' }); i += 3; continue; }
    if (rest.startsWith('\x1b[B') || rest.startsWith('\x1bOB')) { keys.push({ name: 'down', raw: '' }); i += 3; continue; }
    if (rest.startsWith('\x1b[C') || rest.startsWith('\x1bOC')) { keys.push({ name: 'right', raw: '' }); i += 3; continue; }
    if (rest.startsWith('\x1b[D') || rest.startsWith('\x1bOD')) { keys.push({ name: 'left', raw: '' }); i += 3; continue; }
    if (rest.startsWith('\x1b[H') || rest.startsWith('\x1bOH') || rest.startsWith('\x1b[1~')) { keys.push({ name: 'home', raw: '' }); i += rest.startsWith('\x1b[1~') ? 4 : 3; continue; }
    if (rest.startsWith('\x1b[F') || rest.startsWith('\x1bOF') || rest.startsWith('\x1b[4~')) { keys.push({ name: 'end', raw: '' }); i += rest.startsWith('\x1b[4~') ? 4 : 3; continue; }
    if (rest.startsWith('\x1b[3~')) { keys.push({ name: 'delete', raw: '' }); i += 4; continue; }
    if (rest.startsWith('\x1b[Z')) { keys.push({ name: 'tab', raw: '\x1b[Z' }); i += 3; continue; }
    // Any other CSI sequence (Ctrl/Alt+arrows, Home/End with modifiers, mouse,
    // function keys) must be consumed, never typed into the prompt.
    const csi = /^\x1b\[[<?\d;]*[A-Za-z~]/.exec(rest);
    if (csi) {
      keys.push({ name: csiKeyName(csi[0]), raw: '' });
      i += csi[0].length;
      continue;
    }
    // Alt+letter: Alt+B / Alt+F move by word, like readline.
    if (rest.startsWith('\x1b') && rest.length > 1) {
      const next = rest[1]!;
      if (next === 'b') { keys.push({ name: 'word-left', raw: '' }); i += 2; continue; }
      if (next === 'f') { keys.push({ name: 'word-right', raw: '' }); i += 2; continue; }
    }
    if (rest.startsWith('\x1b')) { keys.push({ name: 'escape', raw: '' }); i += 1; continue; }

    const ch = chunk[i]!;
    switch (ch) {
      case '\r': keys.push({ name: 'enter', raw: ch }); i += 1; continue;
      case '\n': keys.push({ name: 'newline', raw: ch }); i += 1; continue;
      case '\t': keys.push({ name: 'tab', raw: ch }); i += 1; continue;
      case '\x7f': case '\b': keys.push({ name: 'backspace', raw: ch }); i += 1; continue;
      case '\x01': keys.push({ name: 'ctrl-a', raw: ch }); i += 1; continue;
      case '\x02': keys.push({ name: 'ctrl-b', raw: ch }); i += 1; continue;
      case '\x03': keys.push({ name: 'ctrl-c', raw: ch }); i += 1; continue;
      case '\x04': keys.push({ name: 'ctrl-d', raw: ch }); i += 1; continue;
      case '\x05': keys.push({ name: 'ctrl-e', raw: ch }); i += 1; continue;
      case '\x06': keys.push({ name: 'ctrl-f', raw: ch }); i += 1; continue;
      case '\x0b': keys.push({ name: 'ctrl-k', raw: ch }); i += 1; continue;
      case '\x0c': keys.push({ name: 'ctrl-l', raw: ch }); i += 1; continue;
      case '\x0e': keys.push({ name: 'newline', raw: ch }); i += 1; continue;
      case '\x12': keys.push({ name: 'ctrl-r', raw: ch }); i += 1; continue;
      case '\x15': keys.push({ name: 'ctrl-u', raw: ch }); i += 1; continue;
      case '\x17': keys.push({ name: 'ctrl-w', raw: ch }); i += 1; continue;
      case '\x19': keys.push({ name: 'ctrl-y', raw: ch }); i += 1; continue;
      default:
        keys.push({ name: 'unknown', raw: ch });
        i += 1;
    }
  }
  return keys;
}

function csiKeyName(seq: string): KeyName {
  const final = seq[seq.length - 1]!;
  // "\x1b[1;5D" = Ctrl+Left, "\x1b[1;3D" = Alt+Left, "\x1b[1;2D" = Shift+Left.
  const modified = /;\d/.test(seq);
  switch (final) {
    case 'A':
      return 'up';
    case 'B':
      return 'down';
    case 'C':
      return modified ? 'word-right' : 'right';
    case 'D':
      return modified ? 'word-left' : 'left';
    case 'H':
      return 'home';
    case 'F':
      return 'end';
    default:
      return 'unknown';
  }
}

export interface Row {
  text: string;
  start: number;
}

export interface InputLayout {
  rows: Row[];
  cursorRow: number;
  cursorCol: number;
}

/**
 * Split one logical line into rows of at most `avail` terminal columns.
 * Iterates code points so an emoji or CJK character is never cut in half, and
 * counts display width so wide characters do not overflow the row.
 * `start` stays in UTF-16 offsets, which is what the caret uses.
 */
export function sliceByWidth(line: string, avail: number): Row[] {
  const rows: Row[] = [];
  let text = '';
  let start = 0;
  let used = 0;
  let offset = 0;
  for (const ch of line) {
    const w = stringWidth(ch);
    if (used + w > avail && text !== '') {
      rows.push({ text, start });
      text = '';
      start = offset;
      used = 0;
    }
    text += ch;
    used += w;
    offset += ch.length;
  }
  rows.push({ text, start });
  return rows;
}

/** Pure layout of the input frame: rows, caret row and caret column. */
export function layoutInput(
  text: string,
  cursor: number,
  opts: { width: number; promptWidth: number },
): InputLayout {
  const width = Math.max(20, opts.width);
  const avail = Math.max(8, width - opts.promptWidth);
  const rows: Row[] = [];
  let start = 0;
  for (const line of text.split('\n')) {
    for (const row of sliceByWidth(line, avail)) {
      rows.push({ text: row.text, start: start + row.start });
    }
    start += line.length + 1;
  }
  const indentFor = (row: number) => (row === 0 ? opts.promptWidth : 2);
  const safeCursor = Math.min(Math.max(0, cursor), text.length);
  let cursorRow = 0;
  let cursorCol = opts.promptWidth;
  rows.forEach((row, i) => {
    const rowEnd = row.start + row.text.length;
    const isLastRow = i === rows.length - 1;
    if (safeCursor >= row.start && (safeCursor < rowEnd || (isLastRow && safeCursor <= rowEnd))) {
      cursorRow = i;
      cursorCol = indentFor(i) + stringWidth(row.text.slice(0, safeCursor - row.start));
    }
  });
  return { rows, cursorRow, cursorCol };
}

// A nested reader must leave the interactive session's console mode intact.
export function acquireRawInput(stdin: NodeJS.ReadStream): () => void {
  if (!stdin.isTTY || stdin.isRaw) return () => {};
  stdin.setRawMode?.(true);
  return () => { stdin.setRawMode?.(false); };
}

export class LineEditor {
  private text = '';
  private cursor = 0;
  private history: string[];
  private historyIndex: number;
  private searchDraft: string | null = null;
  private draft = '';
  private completion: { start: number; end: number; options: string[]; index: number } | null = null;
  private lastRows = 0;
  /** Row of the previous frame the cursor was left on (0 = first row). */
  private lastCursorRow = 0;
  private resolve: ((r: EditorResult) => void) | null = null;
  private cleanup: (() => void) | null = null;
  private escTimer: NodeJS.Timeout | null = null;
  private width: number;
  private killed = false;

  private opts: EditorOptions;

  constructor(opts: EditorOptions = {}) {
    this.opts = opts;
    this.history = opts.history ? [...opts.history] : [];
    this.historyIndex = this.history.length;
    this.width = opts.width ?? process.stdout.columns ?? 80;
  }

  private get stdin(): NodeJS.ReadStream {
    return this.opts.stdin ?? process.stdin;
  }

  private get stdout(): NodeJS.WriteStream {
    return this.opts.stdout ?? process.stdout;
  }

  private get promptText(): string {
    return this.opts.prompt ?? '❯ ';
  }

  private get promptWidth(): number {
    return stringWidth(this.promptText);
  }

  read(): Promise<EditorResult> {
    return new Promise<EditorResult>((resolve) => {
      this.resolve = resolve;
      this.text = this.opts.initialText ?? '';
      this.cursor = this.text.length;
      this.historyIndex = this.history.length;
      this.draft = '';
      this.searchDraft = null;
      this.lastRows = 0;
      this.lastCursorRow = 0;
      this.killed = false;
      const stdin = this.stdin;
      if (stdin.destroyed || stdin.readableEnded) {
        resolve({ type: 'eof' });
        return;
      }
      if (!stdin.isTTY) {
        resolve(this.readPiped());
        return;
      }
      const releaseRaw = acquireRawInput(stdin);
      stdin.setEncoding('utf8');
      // Bracketed paste is a terminal output sequence, not input.
      this.stdout.write('\x1b[?2004h');
      const onEnd = () => this.finish({ type: 'eof' });
      stdin.once('error', onEnd);
      stdin.once('end', onEnd);
      stdin.once('close', onEnd);
      const onData = (data: string) => this.handleData(data);
      const onResize = () => {
        this.width = Math.max(4, (this.stdout.columns ?? 80) - (this.opts.onRender ? 1 : 0));
        this.redraw();
      };
      stdin.on('data', onData);
      this.stdout.on('resize', onResize);
      this.cleanup = () => {
        stdin.off('data', onData);
        stdin.off('error', onEnd);
        stdin.off('end', onEnd);
        stdin.off('close', onEnd);
        this.stdout.off('resize', onResize);
        if (this.escTimer) clearTimeout(this.escTimer);
        this.escTimer = null;
        this.stdout.write('\x1b[?2004l');
        stdin.pause();
        releaseRaw();
        this.lastRows = 0;
        this.lastCursorRow = 0;
      };
      this.redraw();
      stdin.resume();
    });
  }

  private finish(result: EditorResult): void {
    if (!this.resolve) return;
    this.cleanup?.();
    // Leave the cursor on a fresh line after the submitted input.
    if (!this.opts.onRender) this.stdout.write('\n');
    const resolve = this.resolve;
    this.resolve = null;
    resolve(result);
  }

  private async readPiped(): Promise<EditorResult> {
    const chunks: string[] = [];
    const stdin = this.stdin;
    for await (const chunk of stdin) chunks.push(String(chunk));
    const text = chunks.join('').trim();
    return text ? { type: 'submit', text } : { type: 'eof' };
  }

  private handleData(data: string): void {
    if (this.killed) return;
    if (data === '\x1b') {
      // Could be a lone Esc or the start of a sequence; wait a beat.
      if (this.escTimer) clearTimeout(this.escTimer);
      this.escTimer = setTimeout(() => {
        this.escTimer = null;
        this.onKey({ name: 'escape', raw: '' });
      }, 30);
      return;
    }
    if (this.escTimer) {
      clearTimeout(this.escTimer);
      this.escTimer = null;
    }
    for (const key of parseKeys(data)) {
      this.onKey(key);
      if (!this.resolve) break;
    }
  }

  private insert(text: string): void {
    if (!text) return;
    this.text = this.text.slice(0, this.cursor) + text + this.text.slice(this.cursor);
    this.cursor += text.length;
    this.completion = null;
  }

  private onKey(key: Key): void {
    if (key.name !== 'ctrl-r') this.searchDraft = null;
    switch (key.name) {
      case 'page-up': this.opts.onScroll?.(10); return;
      case 'page-down': this.opts.onScroll?.(-10); return;
      case 'ctrl-r':
        this.searchHistory();
        break;
      case 'enter':
        if (this.text.trim() === '') {
          this.redraw();
          return;
        }
        this.commitHistory();
        this.finish({ type: 'submit', text: this.text });
        return;
      case 'newline':
        // Ctrl+J (or Alt+Enter) inserts a line break; plain Enter submits.
        this.insert('\n');
        break;
      case 'backspace':
        if (this.cursor > 0) {
          this.text = this.text.slice(0, this.cursor - 1) + this.text.slice(this.cursor);
          this.cursor -= 1;
          this.completion = null;
        }
        break;
      case 'delete':
        if (this.cursor < this.text.length) {
          this.text = this.text.slice(0, this.cursor) + this.text.slice(this.cursor + 1);
          this.completion = null;
        }
        break;
      case 'left':
        this.cursor = Math.max(0, this.cursor - 1);
        break;
      case 'right':
        this.cursor = Math.min(this.text.length, this.cursor + 1);
        break;
      case 'home':
        this.cursor = this.lineStart(this.cursor);
        break;
      case 'end':
        this.cursor = this.lineEnd(this.cursor);
        break;
      case 'word-left':
        this.cursor = this.wordLeft(this.cursor);
        break;
      case 'word-right':
        this.cursor = this.wordRight(this.cursor);
        break;
      case 'up':
        this.historyMove(-1);
        break;
      case 'down':
        this.historyMove(1);
        break;
      case 'tab':
        this.complete();
        break;
      case 'escape':
        this.completion = null;
        if (this.text.length > 0) {
          this.text = '';
          this.cursor = 0;
        } else {
          this.finish({ type: 'abort' });
          return;
        }
        break;
      case 'ctrl-a':
        this.cursor = this.lineStart(this.cursor);
        break;
      case 'ctrl-e':
        this.cursor = this.lineEnd(this.cursor);
        break;
      case 'ctrl-b':
        this.cursor = Math.max(0, this.cursor - 1);
        break;
      case 'ctrl-f':
        this.cursor = Math.min(this.text.length, this.cursor + 1);
        break;
      case 'ctrl-k':
        this.text = this.text.slice(0, this.cursor);
        break;
      case 'ctrl-u':
        this.text = this.text.slice(this.cursor);
        this.cursor = 0;
        break;
      case 'ctrl-w': {
        const before = this.text.slice(0, this.cursor);
        const trimmed = before.replace(/\s+\S*\s*$/, '');
        this.text = trimmed + this.text.slice(this.cursor);
        this.cursor = trimmed.length;
        break;
      }
      case 'ctrl-l':
        if (!this.opts.onRender) this.stdout.write('\x1b[2J\x1b[H');
        this.lastRows = 0;
        this.lastCursorRow = 0;
        break;
      case 'ctrl-c':
        this.finish({ type: 'abort' });
        return;
      case 'ctrl-d':
        if (this.text === '') {
          this.finish({ type: 'eof' });
          return;
        }
        break;
      default:
        if (key.raw) this.insert(key.raw);
    }
    this.redraw();
  }

  private lineStart(pos: number): number {
    const idx = this.text.lastIndexOf('\n', pos - 1);
    return idx + 1;
  }

  private lineEnd(pos: number): number {
    const idx = this.text.indexOf('\n', pos);
    return idx === -1 ? this.text.length : idx;
  }

  private wordLeft(pos: number): number {
    let i = pos;
    while (i > 0 && /\s/.test(this.text[i - 1]!)) i -= 1;
    while (i > 0 && !/\s/.test(this.text[i - 1]!)) i -= 1;
    return Math.max(0, i);
  }

  private wordRight(pos: number): number {
    let i = pos;
    while (i < this.text.length && /\s/.test(this.text[i]!)) i += 1;
    while (i < this.text.length && !/\s/.test(this.text[i]!)) i += 1;
    return i;
  }

  private searchHistory(): void {
    if (this.searchDraft === null) {
      this.searchDraft = this.text;
      this.draft = this.text;
      this.historyIndex = this.history.length;
    }
    const query = this.searchDraft.toLowerCase();
    let index = this.historyIndex - 1;
    while (index >= 0 && !this.history[index]!.toLowerCase().includes(query)) index--;
    this.historyIndex = index < 0 ? this.history.length : index;
    this.text = this.history[index] ?? this.searchDraft;
    this.cursor = this.text.length;
    this.completion = null;
  }

  private historyMove(delta: number): void {
    if (!this.history.length) return;
    if (this.historyIndex === this.history.length) this.draft = this.text;
    const next = Math.max(0, Math.min(this.history.length, this.historyIndex + delta));
    if (next === this.historyIndex) return;
    this.historyIndex = next;
    this.text = next === this.history.length ? this.draft : this.history[next]!;
    this.cursor = this.text.length;
    this.completion = null;
  }

  private commitHistory(): void {
    const entry = this.text.trim();
    if (!entry) return;
    this.history = this.history.filter((h) => h !== entry);
    this.history.push(entry);
    this.opts.onHistory?.(entry);
  }

  private complete(): void {
    if (!this.opts.completer) return;
    if (!this.completion) {
      const result = this.opts.completer(this.text, this.cursor);
      if (!result || !result.options.length) return;
      this.completion = { ...result, index: 0 };
      this.applyCompletion(result.options[0]!);
    } else {
      this.completion.index = (this.completion.index + 1) % this.completion.options.length;
      this.applyCompletion(this.completion.options[this.completion.index]!);
    }
    this.redraw();
  }

  private applyCompletion(option: string): void {
    if (!this.completion) return;
    const { start, end } = this.completion;
    this.text = this.text.slice(0, start) + option + this.text.slice(end);
    this.cursor = start + option.length;
    this.completion = { ...this.completion, end: start + option.length };
  }

  private layout(): InputLayout {
    return layoutInput(this.text, this.cursor, { width: this.width, promptWidth: this.promptWidth });
  }

  /** Columns of padding before a row's text: the prompt row is wider. */
  private indentFor(absoluteRow: number): number {
    return absoluteRow === 0 ? this.promptWidth : 2;
  }

  redraw(): void {
    const { rows, cursorRow, cursorCol } = this.layout();
    const maxRows = Math.max(1, this.opts.maxRows ?? 6);
    let windowStart = 0;
    if (rows.length > maxRows) {
      windowStart = Math.max(0, Math.min(rows.length - maxRows, cursorRow - maxRows + 1));
    }
    const visible = rows.slice(windowStart, windowStart + maxRows);
    const out: string[] = visible.map((row, i) => {
      const absolute = windowStart + i;
      const indent = ' '.repeat(this.indentFor(absolute));
      return absolute === 0 ? `${this.promptText}${row.text}` : `${indent}${row.text}`;
    });

    const cursorOffset = cursorRow - windowStart;
    if (this.opts.onRender) {
      this.opts.onRender(out, cursorOffset, cursorCol);
      return;
    }
    let buffer = '';
    // Climb back to the first row of the previous frame. The cursor was left on
    // whatever row holds the caret, not necessarily the last one, so moving by
    // `lastRows - 1` would land a row above the frame and erase it.
    if (this.lastRows > 0 && this.lastCursorRow > 0) buffer += `\x1b[${this.lastCursorRow}A`;
    buffer += '\r\x1b[0J';
    // CRLF: a row that fills the terminal width leaves the cursor at the right
    // margin, and a bare LF would start the next row there.
    buffer += out.join('\r\n');

    const up = visible.length - 1 - cursorOffset;
    if (up > 0) buffer += `\x1b[${up}A`;
    buffer += '\r';
    if (cursorCol > 0) buffer += `\x1b[${cursorCol}C`;

    this.lastRows = visible.length;
    this.lastCursorRow = cursorOffset;
    this.stdout.write(buffer);
  }

  /** Programmatic teardown (e.g. on SIGINT from outside). */
  kill(): void {
    this.killed = true;
    this.cleanup?.();
    this.cleanup = null;
    if (!this.opts.onRender) this.stdout.write('\n');
  }
}

/** Ask a single yes/no-ish question using raw keys (used by permission prompts). */
export function readKey(options: { stdin?: NodeJS.ReadStream; stdout?: NodeJS.WriteStream } = {}): Promise<string> {
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  return new Promise((resolve) => {
    if (!stdin.isTTY || stdin.destroyed || stdin.readableEnded) {
      resolve('n');
      return;
    }
    const releaseRaw = acquireRawInput(stdin);
    stdin.setEncoding('utf8');
    const onEnd = () => onData('n');
    const onData = (data: string) => {
      stdin.off('data', onData);
      stdin.off('error', onEnd);
      stdin.off('end', onEnd);
      stdin.off('close', onEnd);
      stdin.pause();
      releaseRaw();
      stdout.write('\n');
      resolve(data);
    };
    stdin.once('error', onEnd);
    stdin.once('end', onEnd);
    stdin.once('close', onEnd);
    stdin.on('data', onData);
    stdin.resume();
  });
}

/** Colour a prompt hint row. */
export function promptHint(width: number): string {
  const items = [
    ['?', 'shortcuts'],
    ['/', 'commands'],
    ['@', 'files'],
    ['esc', 'interrupt'],
  ];
  const hint = items
    .map(([k, label]) => `${P.fg(theme().colors.dim)(k!)} ${P.fg(theme().colors.dim)(label!)}`)
    .join(P.fg(theme().colors.border)('   '));
  // The hint sits on one row: cut it instead of letting it wrap the prompt.
  return truncate(hint, Math.max(1, width));
}
