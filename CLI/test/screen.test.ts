import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ChatScreen } from '../src/ui/screen.ts';

function fixture() {
  const chunks: string[] = [];
  const output = Object.assign(new EventEmitter(), { columns: 60, rows: 12, isTTY: true,
    write(text: string) { chunks.push(text); return true; } });
  const screen = new ChatScreen(output as unknown as NodeJS.WriteStream, 40);
  screen.start();
  return { screen, output, chunks };
}

test('unchanged frames do not write to the terminal again', () => {
  const { screen, chunks } = fixture();
  screen.write('stable\n');
  screen.render();
  const count = chunks.length;
  screen.render();
  assert.equal(chunks.length, count);
  screen.dispose();
});

test('short conversations place the composer below content and clear the remaining rows', () => {
  const { screen, chunks } = fixture();
  screen.write('Welcome\n');
  screen.setComposer(['❯ draft'], 0, 7);
  screen.render();
  const frame = chunks.at(-1)!;
  assert.match(frame, /\x1b\[3;1H\x1b\[2K❯ draft/);
  assert.match(frame, /\x1b\[12;1H\x1b\[2K/);
  assert.match(frame, /\x1b\[3;8H/);
  screen.dispose();
});

test('screen schedules new updates after an inline dialog closes', async () => {
  const { screen, chunks } = fixture();
  screen.write('before\n');
  screen.dispose();
  screen.start();
  screen.write('after dialog\n');
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.match(chunks.at(-1)!, /after dialog/);
  screen.dispose();
});

test('busy draft wraps and keeps its end visible after resize', () => {
  const { screen, chunks, output } = fixture();
  screen.setDraft('a'.repeat(90) + 'FIM');
  screen.render();
  assert.match(chunks.at(-1)!, /FIM/);
  output.columns = 25;
  output.emit('resize');
  screen.render();
  assert.match(chunks.at(-1)!, /FIM/);
  screen.dispose();
});

test('conversation stays above the fixed composer, with bounded history and scrollback', () => {
  const { screen, chunks } = fixture();
  screen.setComposer(['❯ draft'], 0, 7);
  for (let i = 0; i < 100; i++) screen.write(`message ${i}\n`);
  screen.render();
  assert.ok(screen.historySize <= 40);
  assert.match(chunks.at(-1)!, /message 99/);
  assert.match(chunks.at(-1)!, /❯ draft/);
  screen.scroll(8);
  screen.render();
  assert.doesNotMatch(chunks.at(-1)!, /message 99/);
  screen.write('new message\n');
  screen.render();
  assert.doesNotMatch(chunks.at(-1)!, /new message/);
  screen.scroll(-1000);
  screen.render();
  assert.match(chunks.at(-1)!, /new message/);
  screen.dispose();
  assert.match(chunks.at(-1)!, /\x1b\[\?1049l/);
  assert.equal(screen.output.listenerCount('resize'), 0);
});

test('spinner carriage returns replace a line and terminal control injection is discarded', () => {
  const { screen, chunks, output } = fixture();
  screen.write('old spinner\r\x1b[2Knew spinner');
  screen.write('\x1b]52;c;secret\x07\x1b[2J');
  output.rows = 7;
  output.emit('resize');
  screen.render();
  const frame = chunks.at(-1)!;
  assert.match(frame, /new spinner/);
  assert.doesNotMatch(frame, /old spinner|secret|\x1b\[2J/);
  screen.dispose();
});

test('split escape sequences cannot escape the conversation and reopening restores the screen', () => {
  const { screen, chunks } = fixture();
  screen.write('visible\x1b]52;c;');
  screen.write('clipboard payload\x07\n');
  screen.setComposer(['❯ \x1b[2Jdraft'], 0, 7);
  screen.render();
  assert.match(chunks.at(-1)!, /visible/);
  assert.doesNotMatch(chunks.at(-1)!, /clipboard|\x1b\[2J/);
  screen.dispose();
  screen.start();
  assert.match(chunks.at(-1)!, /visible/);
  screen.dispose();
});

test('CRLF preserves messages and resizing wraps long output without losing its end', () => {
  const { screen, output, chunks } = fixture();
  screen.write('keep me\r');
  screen.write('\n');
  screen.write('a'.repeat(65) + 'END\n');
  output.columns = 30;
  screen.render();
  assert.match(chunks.at(-1)!, /keep me/);
  assert.match(chunks.at(-1)!, /END/);
  screen.dispose();
});
