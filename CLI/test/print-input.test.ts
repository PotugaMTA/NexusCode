import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSession } from '../src/core/sessions.ts';
import { userMessage } from '../src/core/messages.ts';

const cli = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));

test('CLI rejects a misspelled permission mode before starting a session', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-invalid-mode-'));
  const result = spawnSync(process.execPath,
    ['--experimental-strip-types', cli, '--mock', '-p', '--mode', 'paln', 'hello'],
    { cwd: dir, env: { ...process.env, NEXUSCODE_HOME: dir }, input: '', encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown permission mode.*paln/);
  assert.match(result.stderr, /ask.*accept-edits.*plan.*yolo/);
});

test('print accepts piped UTF-8 alone or alongside an instruction, and rejects oversized input', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-pipe-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args: string[], input: string) => spawnSync(process.execPath,
    ['--experimental-strip-types', cli, '--mock', '-p', '--output-format', 'json', ...args],
    { cwd: dir, env: { ...process.env, NEXUSCODE_HOME: dir }, input, encoding: 'utf8', timeout: 10000 });
  const piped = 'ação\r\nlinha 2\n';
  for (const args of [[], ['--stdin', 'resuma']]) {
    const result = run(args, piped);
    assert.equal(result.status, 0, result.stderr);
    const id = JSON.parse(result.stdout).session_id;
    const session = JSON.parse(readFileSync(join(dir, 'sessions', id + '.json'), 'utf8'));
    assert.equal(session.messages[0].content[0].text, args.length ? 'resuma\n\n' + piped : piped);
  }
  const tooLarge = run([], 'x'.repeat(1024 * 1024 + 1));
  assert.equal(tooLarge.status, 1);
  assert.match(tooLarge.stderr, /exceeds 1 MiB/);
});

test('CLI resumes with the saved model, rejects a missing ID, and filters saved sessions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, NEXUSCODE_HOME: dir, NEXUSCODE_PROVIDER: 'anthropic' };
  delete (env as NodeJS.ProcessEnv).ANTHROPIC_API_KEY;
  const run = (...args: string[]) => spawnSync(process.execPath,
    ['--experimental-strip-types', cli, ...args],
    { cwd: dir, env, input: '', encoding: 'utf8', timeout: 10000 });
  const session = createSession({ cwd: dir, provider: 'mock', model: 'saved-model' });
  session.title = 'Revisar menus';
  session.messages.push(userMessage(session.title));
  mkdirSync(join(dir, 'sessions'));
  writeFileSync(join(dir, 'sessions', session.id + '.json'), JSON.stringify(session));

  const failed = run('-p', '--mock', '--resume=missing-id', 'teste');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Session missing-id not found/);

  const chat = run('resume', session.id);
  assert.equal(chat.status, 0, chat.stderr);

  const result = run('-p', 'teste', '--resume', '--output-format', 'json');
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.session_id, session.id);
  assert.equal(payload.model, 'saved-model');
  assert.equal(payload.provider, 'mock');

  const overridden = run('-p', 'teste', '--resume', session.id, '--model', 'new-model', '--output-format', 'json');
  assert.equal(overridden.status, 0, overridden.stderr);
  assert.equal(JSON.parse(overridden.stdout).model, 'new-model');
  const stored = JSON.parse(readFileSync(join(dir, 'sessions', session.id + '.json'), 'utf8'));
  assert.equal(stored.model, 'new-model');

  const matching = run('sessions', 'MENUS', '--output-format', 'json');
  assert.equal(matching.status, 0, matching.stderr);
  assert.deepEqual(JSON.parse(matching.stdout).map((item: { id: string }) => item.id), [session.id]);
  const unmatched = run('sessions', 'inexistente');
  assert.equal(unmatched.status, 0, unmatched.stderr);
  assert.match(unmatched.stdout, /No matching sessions/);

  const transcript = run('sessions', '--show', session.id, '--output-format', 'json');
  assert.equal(transcript.status, 0, transcript.stderr);
  const conversation = JSON.parse(transcript.stdout);
  assert.equal(conversation.id, session.id);
  assert.equal(conversation.model, 'new-model');
  assert.deepEqual(conversation.messages[0], { role: 'user', text: 'Revisar menus' });
});
