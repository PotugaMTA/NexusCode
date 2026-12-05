import { truncate } from './layout.ts';
import { stringWidth } from './theme.ts';
import { layoutInput } from './input.ts';

/** Bounded alternate-screen transcript. Only SGR styling may reach the terminal. */
export class ChatScreen {
  private history: string[] = [];
  private tail = '';
  private pendingEscape = '';
  private carriageReturn = false;
  private cachedWidth = 0;
  private wrapped = new Map<string, string[]>();
  private offset = 0;
  private composer = ['❯ '];
  private caret = { row: 0, col: 2 };
  private timer: NodeJS.Timeout | undefined;
  private active = false;
  private lastFrame = '';
  private draft: string | null = null;
  private readonly resize = () => {
    this.lastFrame = '';
    if (this.draft !== null) this.setDraft(this.draft);
    else this.schedule();
  };
  readonly output: NodeJS.WriteStream;
  private readonly limit: number;

  constructor(output: NodeJS.WriteStream, limit = 2000) {
    this.output = output;
    this.limit = Math.max(20, limit);
  }
  get historySize(): number { return this.history.length; }
  start(): void {
    if (this.active) return;
    this.active = true;
    this.lastFrame = '';
    this.output.write('\x1b[?1049h\x1b[2J\x1b[H');
    this.output.on('resize', this.resize);
    this.render();
  }
  setComposer(lines: string[], row: number, col: number): void {
    this.draft = null;
    this.composer = lines;
    this.caret = { row, col };
    this.schedule();
  }
  setDraft(text: string): void {
    this.draft = text;
    const layout = layoutInput(text, text.length, {
      width: Math.max(4, (this.output.columns ?? 80) - 1), promptWidth: 2,
    });
    this.composer = layout.rows.map((row, i) => `${i === 0 ? '❯ ' : '  '}${row.text}`);
    this.caret = { row: layout.cursorRow, col: layout.cursorCol };
    this.schedule();
  }
  scroll(rows: number): void {
    const width = Math.max(1, (this.output.columns ?? 80) - 1);
    const total = this.history.reduce((sum, line) => sum + this.wrapLine(line, width).length, 0);
    this.offset = Math.max(0, Math.min(total, this.offset + rows));
    this.schedule();
  }
  clear(): void {
    this.history = []; this.tail = ''; this.offset = 0; this.pendingEscape = '';
    this.carriageReturn = false; this.wrapped.clear(); this.schedule();
  }
  write(chunk: string): void {
    const text = this.pendingEscape + chunk;
    this.pendingEscape = '';
    for (let i = 0; i < text.length;) {
      const ch = text[i]!;
      if (ch === '\x1b') {
        const rest = text.slice(i);
        const sequence = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][\s\S]*?(?:\x07|\x1b\\)|[^\[\]])/.exec(rest);
        if (!sequence) { this.pendingEscape = rest.slice(0, 4096); break; }
        const code = sequence[0];
        if (/^\x1b\[[\d;]*m$/.test(code)) this.tail += code;
        if (code === '\x1b[2K') { this.tail = ''; this.carriageReturn = false; }
        i += code.length;
        continue;
      }
      i++;
      if (ch === '\r') { this.carriageReturn = true; continue; }
      if (this.carriageReturn && ch !== '\n') this.tail = '';
      this.carriageReturn = false;
      if (ch === '\n') {
        this.history.push(this.tail);
        this.tail = '';
        if (this.offset > 0) this.offset += this.wrapLine(this.history.at(-1)!, Math.max(1, (this.output.columns ?? 80) - 1)).length;
        if (this.history.length > this.limit) this.history.shift();
      } else if (ch === '\t') this.tail += '  ';
      else if (ch >= ' ' && ch !== '\x7f') this.tail += ch;
      // Protect memory from unbroken tool output as well as many short lines.
      if (this.tail.length > 16384) { this.history.push(this.tail); this.tail = ''; }
      if (this.history.length > this.limit) this.history.shift();
    }
    this.schedule();
  }
  private schedule(): void {
    if (!this.active || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; this.render(); }, 33);
    this.timer.unref();
  }
  private wrapLine(text: string, width: number): string[] {
    if (this.cachedWidth !== width || this.wrapped.size > this.limit * 2) {
      this.wrapped.clear();
      this.cachedWidth = width;
    }
    const cached = this.wrapped.get(text);
    if (cached) return cached;
    const lines: string[] = [];
    let line = '', columns = 0, style = '';
    for (const token of text.match(/\x1b\[[\d;]*m|[^]/gu) ?? []) {
      if (token.startsWith('\x1b')) {
        style = token === '\x1b[0m' ? '' : (style + token).slice(-512);
        line += token;
        continue;
      }
      const size = stringWidth(token);
      if (columns + size > width && columns > 0) { lines.push(line); line = style; columns = 0; }
      line += token;
      columns += size;
    }
    lines.push(line);
    this.wrapped.set(text, lines);
    return lines;
  }
  render(): void {
    if (!this.active) return;
    const width = Math.max(1, (this.output.columns ?? 80) - 1);
    const height = Math.max(4, this.output.rows ?? 24);
    const count = Math.min(this.composer.length || 1, Math.max(1, height - 4));
    const start = Math.max(0, this.caret.row - count + 1);
    const input = this.composer.slice(start, start + count);
    const available = height - count - 3;
    const all = [...this.history, ...(this.tail ? [this.tail] : [])].flatMap(line => this.wrapLine(line, width));
    this.offset = Math.min(this.offset, Math.max(0, all.length - available));
    const end = Math.max(0, all.length - this.offset);
    const visible = all.slice(Math.max(0, end - available), end);
    const inputTop = visible.length;
    const rows = [...visible, '─'.repeat(width), ...input, '─'.repeat(width),
      this.offset ? 'Page Down: latest messages · Page Up: history' : '? shortcuts · Enter send · Ctrl+J newline · Esc interrupt'];
    while (rows.length < height) rows.push('');
    let frame = '\x1b[?25l';
    rows.forEach((line, index) => {
      // Defense in depth for the editor and status text too.
      const safe = line.replace(/\x1b\](?:[^\x07]|\x1b(?!\\))*(?:\x07|\x1b\\)/g, '')
        .replace(/\x1b\[[0-?]*[ -/]*([@-~])/g, (code, final: string) => final === 'm' ? code : '')
        .replace(/\x1b\[[\d;]*m|[\x00-\x1f\x7f-\x9f]/g, token => token.startsWith('\x1b[') ? token : '');
      frame += `\x1b[${index + 1};1H\x1b[2K${truncate(safe, width)}\x1b[0m`;
    });
    const row = inputTop + 2 + Math.max(0, Math.min(count - 1, this.caret.row - start));
    const col = Math.min(width, Math.max(0, this.caret.col)) + 1;
    frame += `\x1b[${row};${col}H\x1b[?25h`;
    if (frame === this.lastFrame) return;
    this.lastFrame = frame;
    this.output.write(frame);
  }
  dispose(): void {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.output.off('resize', this.resize);
    this.output.write('\x1b[0m\x1b[?2004l\x1b[?25h\x1b[?1049l');
  }
}
