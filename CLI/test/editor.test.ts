import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { App } from '../src/cli/app.ts';
import { TerminalUI } from '../src/cli/ui.ts';
import { DEFAULT_CONFIG } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readKey, LineEditor, layoutInput, parseKeys, sliceByWidth } from '../src/ui/input.ts';

/** A fake TTY pair that records everything the editor writes. */
function fakeTty(width: number) {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode() {
      /* raw mode is a terminal concern */
    },
  });
  const chunks: string[] = [];
  const stdout = Object.assign(new EventEmitter(), {
    columns: width,
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
  });
  return {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    output: () => chunks.join(''),
    clear: () => {
      chunks.length = 0;
    },
  };
}

const typed = (tty: ReturnType<typeof fakeTty>, text: string) => {
  tty.stdin.emit('data', text);
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('fixed composer renders through its host without erasing the conversation', async () => {
  const tty = fakeTty(24);
  const frames: string[][] = [];
  const scrolls: number[] = [];
  const editor = new LineEditor({ stdin: tty.stdin, stdout: tty.stdout,
    onRender: (lines) => frames.push(lines), onScroll: rows => scrolls.push(rows) });
  const result = editor.read();
  typed(tty, 'kept draft');
  typed(tty, '\x1b[5~');
  typed(tty, '\x1b[6~');
  assert.deepEqual(scrolls, [10, -10]);
  assert.match(frames.at(-1)!.join(''), /kept draft/);
  assert.doesNotMatch(tty.output(), /\x1b\[0J/);
  typed(tty, '\r');
  assert.deepEqual(await result, { type: 'submit', text: 'kept draft' });
});

test('framing the prompt never reaches above its own rows', async () => {
  const tty = fakeTty(24);
  const editor = new LineEditor({ stdin: tty.stdin, stdout: tty.stdout, width: 24, prompt: '❯ ' });
  const done = editor.read();

  // Long enough to wrap into several rows at 24 columns.
  typed(tty, 'aaaa bbbb cccc dddd eeee ffff gggg');
  await tick();
  typed(tty, '\x01'); // ctrl+a: caret to the start of the first row
  await tick();

  tty.clear();
  typed(tty, 'x'); // redraw while the caret still sits on row 0
  await tick();
  const frame = tty.output();

  // The cursor is on the frame's first row, so clearing the frame must not move
  // up: one row too far erases the statusline and everything above it.
  assert.ok(frame.startsWith('\r\x1b[0J'), `frame cleared from the wrong row: ${JSON.stringify(frame)}`);

  typed(tty, '\r');
  await tick();
  await done;
});

test('rows are separated by CRLF so a full row does not shift the next one', async () => {
  const tty = fakeTty(20);
  const editor = new LineEditor({ stdin: tty.stdin, stdout: tty.stdout, width: 20, prompt: '❯ ' });
  const done = editor.read();

  typed(tty, '0123456789012345678901234'); // fills whole rows exactly
  await tick();
  typed(tty, 'z');
  await tick();
  tty.clear();
  typed(tty, 'y');
  await tick();

  const frame = tty.output();
  assert.equal(/[^\r]\n/.test(frame), false, `bare LF in frame: ${JSON.stringify(frame)}`);

  typed(tty, '\r');
  await tick();
  await done;
});

test('a keystroke on a middle row climbs back by that row, not by the last one', async () => {
  const tty = fakeTty(30);
  const editor = new LineEditor({ stdin: tty.stdin, stdout: tty.stdout, width: 30, prompt: '❯ ' });
  const done = editor.read();

  typed(tty, 'aaa');
  await tick();
  typed(tty, '\x0e'); // ctrl+j: newline inside the editor
  await tick();
  typed(tty, 'bbb');
  await tick();
  typed(tty, '\x0e');
  await tick();
  typed(tty, 'ccc');
  await tick();

  // Move the caret from the end of the third row onto the second one.
  for (let i = 0; i < 5; i += 1) {
    typed(tty, '\x1b[D');
    await tick();
  }
  tty.clear();
  typed(tty, 'A');
  await tick();

  const frame = tty.output();
  // Three rows, caret on row 1: exactly one step up. Two steps would erase the
  // statusline above the prompt.
  assert.ok(frame.startsWith('\x1b[1A\r\x1b[0J'), `wrong climb from a middle row: ${JSON.stringify(frame)}`);

  typed(tty, '\r');
  await tick();
  await done;
});

test('parseKeys keeps a bracketed paste as one chunk', () => {
  const keys = parseKeys('\x1b[200~two\nlines\x1b[201~');
  assert.equal(keys.length, 1);
  assert.equal(keys[0]?.name, 'unknown');
  assert.equal(keys[0]?.raw, 'two\nlines');
});

test('rows are measured in terminal columns, not code units', () => {
  // Each emoji is one code point but two columns.
  assert.deepEqual(
    sliceByWidth('🎉🎉🎉🎉', 8).map((row) => row.text),
    ['🎉🎉🎉🎉'],
  );
  assert.deepEqual(
    sliceByWidth('🎉🎉🎉🎉🎉', 8).map((row) => row.text),
    ['🎉🎉🎉🎉', '🎉'],
  );
  for (const row of sliceByWidth('a🎉b🎉c', 4)) {
    assert.equal(/[\uD800-\uDBFF]$/.test(row.text), false, `split a surrogate pair: ${row.text}`);
  }
  assert.deepEqual(
    sliceByWidth('a🎉b🎉c', 4).map((row) => row.text),
    ['a🎉b', '🎉c'],
  );
});

test('the caret column counts wide characters', () => {
  const layout = layoutInput('🎉🎉ab', 6, { width: 40, promptWidth: 2 });
  assert.equal(layout.rows.length, 1);
  // prompt (2) + 🎉 (2) + 🎉 (2) + a + b
  assert.equal(layout.cursorCol, 8);
});

test('modified arrows move by word and never type escape codes', () => {
  assert.deepEqual(parseKeys('\x1b[1;5D'), [{ name: 'word-left', raw: '' }]);
  assert.deepEqual(parseKeys('\x1b[1;5C'), [{ name: 'word-right', raw: '' }]);
  assert.deepEqual(parseKeys('\x1b[1;3D'), [{ name: 'word-left', raw: '' }]);
  assert.deepEqual(parseKeys('\x1bb'), [{ name: 'word-left', raw: '' }]);
  assert.deepEqual(parseKeys('\x1bf'), [{ name: 'word-right', raw: '' }]);
  // Mouse reports and function keys are swallowed, not inserted as text.
  assert.deepEqual(parseKeys('\x1b[5~'), [{ name: 'page-up', raw: '' }]);
  assert.deepEqual(parseKeys('\x1b[6~'), [{ name: 'page-down', raw: '' }]);
  for (const seq of ['\x1b[<0;12;5M', '\x1b[2~']) {
    const keys = parseKeys(seq);
    assert.equal(keys.length, 1, `sequence was split: ${seq}`);
    assert.equal(keys[0]?.name, 'unknown');
    assert.equal(keys[0]?.raw, '');
  }
});

test('ctrl+left moves the caret by word inside the prompt', async () => {
  const tty = fakeTty(40);
  const editor = new LineEditor({ stdin: tty.stdin, stdout: tty.stdout, width: 40, prompt: '❯ ' });
  const done = editor.read();

  typed(tty, 'alpha beta gamma');
  await tick();
  typed(tty, '\x1b[1;5D'); // ctrl+left: caret before "gamma"
  await tick();
  typed(tty, 'X');
  await tick();
  typed(tty, '\r');
  await tick();

  const result = await done;
  assert.equal(result.type, 'submit');
  assert.equal(result.type === 'submit' ? result.text : '', 'alpha beta Xgamma');
});

test('terminal disconnect settles a waiting editor and denies a pending permission', async () => {
  const tty = fakeTty(80);
  const waiting = new LineEditor(tty).read();
  tty.stdin.emit('end');
  assert.deepEqual(await waiting, { type: 'eof' });
  const permission = readKey(tty);
  tty.stdin.emit('close');
  assert.equal(await permission, 'n');
  assert.equal(tty.stdin.listenerCount('data'), 0);
});

test('text entered during generation returns as an editable draft in the same session', { timeout: 3000 }, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nexus-draft-'));
  const previous = process.env.NEXUSCODE_HOME;
  process.env.NEXUSCODE_HOME = cwd;
  t.after(() => {
    if (previous === undefined) delete process.env.NEXUSCODE_HOME;
    else process.env.NEXUSCODE_HOME = previous;
    rmSync(cwd, { recursive: true, force: true });
  });
  const tty = fakeTty(80);
  const modes: boolean[] = [];
  Object.assign(tty.stdin, { setRawMode(raw: boolean) {
    tty.stdin.isRaw = raw;
    modes.push(raw);
    return tty.stdin;
  } });
  const session = createSession({ cwd, provider: 'mock', model: 'test' });
  const config = structuredClone(DEFAULT_CONFIG);
  config.ui.statusline = false;
  const app = new App({
    config, cwd, home: cwd, configPath: join(cwd, 'config.json'), session,
    providerId: 'mock', model: 'test', quiet: true, ui: new TerminalUI(tty),
    createProvider: () => ({
      id: 'mock', label: 'test',
      async *chat() {
        if (session.turns === 1) {
          typed(tty, 'second\r');
          setImmediate(() => typed(tty, ' edited\r'));
        } else {
          setImmediate(() => typed(tty, '/quit\r'));
        }
        yield { type: 'text', text: 'ok' };
      },
    }),
  });
  await app.run('first');
  const inputs = session.messages.filter(m => m.role === 'user').map(m => m.content[0]);
  assert.deepEqual(inputs, [{ type: 'text', text: 'first' }, { type: 'text', text: 'second edited' }]);
  assert.deepEqual(modes, [true, false]);
  assert.equal(tty.stdin.listenerCount('data'), 0);
});

test('a block of 1024 printable characters draws one input frame', async () => {
  const tty = fakeTty(80);
  const done = new LineEditor(tty).read();
  tty.clear();
  const input = 'x'.repeat(1024);
  typed(tty, input);
  const frames = tty.output().split('\r\x1b[0J').length - 1;
  typed(tty, '\r');
  assert.deepEqual(await done, { type: 'submit', text: input });
  assert.equal(frames, 1);
});

test('Ctrl+R cycles through matching prompts and restores the draft', async () => {
  const tty = fakeTty(80);
  const done = new LineEditor({ ...tty, history: ['Revisar A', 'outra tarefa', 'revisar B'] }).read();
  typed(tty, 'REV');
  for (const expected of ['revisar B', 'Revisar A', 'REV', 'revisar B']) {
    tty.clear();
    typed(tty, '\x12');
    assert.ok(tty.output().includes('❯ ' + expected));
  }
  typed(tty, '!\r');
  assert.deepEqual(await done, { type: 'submit', text: 'revisar B!' });
});
