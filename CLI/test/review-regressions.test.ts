import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSubagent } from '../src/core/subagent.ts';
import type { LlmProvider } from '../src/llm/types.ts';
import { App } from '../src/cli/app.ts';
import type { TerminalUI } from '../src/cli/ui.ts';
import { DEFAULT_CONFIG } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { userMessage, assistantMessage, toolResultMessage } from '../src/core/messages.ts';

test('subagent rejects a model call outside its tool allow-list before execution', async () => {
  let executed = false;
  const provider: LlmProvider = { id: 'test', label: 'test', async *chat() {
    yield { type: 'tool_call', id: 'forbidden', name: 'Bash', input: { command: 'echo forbidden' } };
    yield { type: 'stop', reason: 'tool_use' };
  } };
  await runSubagent({ provider, model: 'test', system: '', tools: [],
    executeTool: async call => { executed = true; return { call, result: { output: '' }, durationMs: 0, denied: false }; },
    signal: new AbortController().signal, maxTurns: 1,
  }, { description: 'test', prompt: 'test', kind: 'general' });
  assert.equal(executed, false);
});

test('rewind counts user turns instead of tool results and compact invalidates old indexes', async t => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-review-'));
  const previous = process.env.NEXUSCODE_HOME;
  process.env.NEXUSCODE_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.NEXUSCODE_HOME; else process.env.NEXUSCODE_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const session = createSession({ cwd: home, provider: 'test', model: 'test' });
  session.messages = [userMessage('one'), assistantMessage([{ type: 'tool_use', id: 't', name: 'Read', input: {} }]),
    toolResultMessage([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]),
    assistantMessage([{ type: 'text', text: 'done' }]), userMessage('two'), assistantMessage([{ type: 'text', text: 'done' }])];
  session.checkpoints = [{ turn: 1, index: 0, at: 1, label: 'one' }, { turn: 2, index: 4, at: 2, label: 'two' }];
  const provider: LlmProvider = { id: 'test', label: 'test', async *chat() { yield { type: 'text', text: 'summary' }; } };
  const ui = { startSpinner() {}, stopSpinner() {}, success() {}, blank() {}, markdown() {}, error() {} } as unknown as TerminalUI;
  const app = new App({ ui, config: { ...DEFAULT_CONFIG, context: { ...DEFAULT_CONFIG.context, keepRecentMessages: 1 } },
    configPath: join(home, 'config.json'), session, providerId: 'test', model: 'test', cwd: home, home,
    createProvider: () => provider });
  assert.equal(app.rewindTo(2).ok, true);
  assert.equal(session.turns, 1);
  session.messages.push(userMessage('next'), assistantMessage([{ type: 'text', text: 'reply' }]));
  await app.compact();
  assert.deepEqual(app.checkpoints(), []);
  assert.equal(app.rewindTo(1).ok, false);
});
