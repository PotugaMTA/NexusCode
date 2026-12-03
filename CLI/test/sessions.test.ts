import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSession, loadSession, latestSession, listSessions } from '../src/core/sessions.ts';
import { userMessage } from '../src/core/messages.ts';
import { paths } from '../src/core/paths.ts';

process.env.NEXUSCODE_HOME = mkdtempSync(join(tmpdir(), 'nexus-session-validation-'));
mkdirSync(paths.sessions(), { recursive: true });

test('corrupt sessions are skipped without changing their saved contents', () => {
  const good = createSession({ cwd: tmpdir(), provider: 'mock', model: 'test' });
  good.messages = [userMessage('valid conversation')];
  good.updatedAt = 1;
  writeFileSync(paths.session(good.id), JSON.stringify(good));
  const patches = [
    { messages: [null] }, { messages: [{ role: 'user', content: 'invalid' }] },
    { messages: [{ role: 'user', content: [{ type: 'text', text: 10 }] }] },
    { usage: { inputTokens: 'oops', outputTokens: 0, cost: 0 } },
    { provider: 10 }, { model: null }, { updatedAt: 'tomorrow' },
    { version: 999 }, { todos: [{ content: 'todo', status: 'invalid' }] },
  ];
  patches.forEach((patch, i) => {
    const id = `20261203-120000-${String(i).padStart(4, '0')}`;
    const data = JSON.stringify({ ...good, id, updatedAt: 100 + i, ...patch });
    writeFileSync(paths.session(id), data);
    assert.equal(loadSession(id), null, JSON.stringify(patch));
    assert.equal(readFileSync(paths.session(id), 'utf8'), data);
  });
  assert.deepEqual(listSessions().map(s => s.id), [good.id]);
  assert.equal(latestSession()?.id, good.id);
});

test('older sessions with missing optional metadata get usable defaults', () => {
  const s = createSession({ cwd: tmpdir(), provider: 'mock', model: 'test' });
  const raw: Record<string, unknown> = { ...s, messages: [userMessage('old session')] };
  for (const key of ['version', 'todos', 'usage', 'turns', 'title']) delete raw[key];
  writeFileSync(paths.session(s.id), JSON.stringify(raw));
  const loaded = loadSession(s.id);
  assert.ok(loaded);
  assert.deepEqual(loaded.usage, { inputTokens: 0, outputTokens: 0, cost: 0 });
  assert.deepEqual(loaded.todos, []);
  assert.equal(loaded.turns, 0);
  assert.equal(loaded.title, 'old session');
  assert.equal(loaded.version, 1);
});
