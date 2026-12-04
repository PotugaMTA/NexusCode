import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { promptSecret } from '../src/cli/onboarding.ts';
import type { TerminalUI } from '../src/cli/ui.ts';

function terminal() {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} });
  let output = '';
  const ui = { stdin, stdout: { write(text: string) { output += text; } } } as unknown as TerminalUI;
  return { stdin, ui, output: () => output };
}

test('secret input distinguishes cancellation from preserving an existing key', async () => {
  for (const key of ['\x1b', '\x03']) {
    const tty = terminal();
    const answer = promptSecret(tty.ui, 'Key', true);
    tty.stdin.emit('data', 'fake-secret');
    tty.stdin.emit('data', key);
    await assert.rejects(answer, /cancelled/);
    assert.ok(!tty.output().includes('fake-secret'));
    assert.equal(tty.stdin.listenerCount('data'), 0);
    assert.equal(tty.stdin.listenerCount('end'), 0);
  }
  const tty = terminal();
  const answer = promptSecret(tty.ui, 'Key', true);
  tty.stdin.emit('data', '\r');
  assert.equal(await answer, '');
});

test('secret input cancels at EOF and bounds input length', async () => {
  const tty = terminal();
  const answer = promptSecret(tty.ui, 'Key', true);
  tty.stdin.emit('end');
  await assert.rejects(answer, /cancelled/);
  const next = promptSecret(tty.ui, 'Key', true);
  tty.stdin.emit('data', 'a'.repeat(9000));
  tty.stdin.emit('data', '\r');
  assert.equal((await next).length, 8192);
  assert.ok(!tty.output().includes('aaaa'));
});
