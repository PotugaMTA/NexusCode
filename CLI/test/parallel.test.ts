import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runAgent } from '../src/core/agent.ts';
import { runSubagent } from '../src/core/subagent.ts';
import { createToolExecutor } from '../src/core/tool-runner.ts';
import { DEFAULT_CONFIG, type Config } from '../src/core/config.ts';
import type { Message } from '../src/core/messages.ts';
import type { ToolExecutor } from '../src/core/tool-runner.ts';
import type { ChatParams, LlmProvider, StreamEvent } from '../src/llm/types.ts';
import type { SubagentRequest, ToolContext, ToolResult } from '../src/tools/types.ts';
import { taskTool } from '../src/tools/subagent.ts';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class ScriptedProvider implements LlmProvider {
  readonly id = 'scripted';
  readonly label = 'Scripted';
  calls = 0;
  private script: Array<() => AsyncGenerator<StreamEvent>>;

  constructor(script: Array<() => AsyncGenerator<StreamEvent>>) {
    this.script = script;
  }

  async *chat(_params: ChatParams): AsyncGenerator<StreamEvent> {
    const step = this.script[Math.min(this.calls, this.script.length - 1)]!;
    this.calls += 1;
    yield* step();
  }
}

function toolTurn(calls: Array<{ id: string; name: string; input: Record<string, unknown> }>) {
  return async function* (): AsyncGenerator<StreamEvent> {
    for (const call of calls) yield { type: 'tool_call', ...call };
    yield { type: 'stop', reason: 'tool_use' };
  };
}

function textTurn(text: string) {
  return async function* (): AsyncGenerator<StreamEvent> {
    yield { type: 'text', text };
    yield { type: 'stop', reason: 'end_turn' };
  };
}

function makeExecutor(tracker: { active: number; max: number }, waitMs = 40): ToolExecutor {
  return async (call) => {
    tracker.active += 1;
    tracker.max = Math.max(tracker.max, tracker.active);
    await delay(waitMs);
    tracker.active -= 1;
    return {
      call,
      durationMs: waitMs,
      denied: false,
      result: { output: `result:${call.name}`, summary: 'ok' } satisfies ToolResult,
    };
  };
}

const baseMessages = (): Message[] => [{ role: 'user', content: [{ type: 'text', text: 'go' }] }];

test('independent read-only tools run in parallel', async () => {
  const provider = new ScriptedProvider([
    toolTurn([
      { id: 'a', name: 'Read', input: { file_path: 'a.ts' } },
      { id: 'b', name: 'Glob', input: { pattern: '**/*.ts' } },
      { id: 'c', name: 'Grep', input: { pattern: 'todo' } },
    ]),
    textTurn('done'),
  ]);
  const tracker = { active: 0, max: 0 };
  const messages = baseMessages();
  const events: any[] = [];
  for await (const event of runAgent({
    provider,
    model: 'm',
    system: 's',
    messages,
    tools: [],
    maxTurns: 3,
    signal: new AbortController().signal,
    executeTool: makeExecutor(tracker),
  })) {
    events.push(event);
  }
  assert.equal(tracker.max, 3, 'all three reads should overlap');
  const results = messages[2]!.content.filter((block) => block.type === 'tool_result');
  assert.deepEqual(
    results.map((block) => block.type === 'tool_result' && block.tool_use_id),
    ['a', 'b', 'c'],
    'results keep the call order',
  );
});

test('a write in the batch forces sequential execution', async () => {
  const provider = new ScriptedProvider([
    toolTurn([
      { id: 'a', name: 'Read', input: { file_path: 'a.ts' } },
      { id: 'b', name: 'Write', input: { file_path: 'b.ts', content: 'x' } },
    ]),
    textTurn('done'),
  ]);
  const tracker = { active: 0, max: 0 };
  for await (const _event of runAgent({
    provider,
    model: 'm',
    system: 's',
    messages: baseMessages(),
    tools: [],
    maxTurns: 3,
    signal: new AbortController().signal,
    executeTool: makeExecutor(tracker),
  })) {
    // drain
  }
  assert.equal(tracker.max, 1, 'writes must not overlap with anything');
});

test('parallel can be disabled by config', async () => {
  const provider = new ScriptedProvider([
    toolTurn([
      { id: 'a', name: 'Read', input: { file_path: 'a.ts' } },
      { id: 'b', name: 'Read', input: { file_path: 'b.ts' } },
    ]),
    textTurn('done'),
  ]);
  const tracker = { active: 0, max: 0 };
  for await (const _event of runAgent({
    provider,
    model: 'm',
    system: 's',
    messages: baseMessages(),
    tools: [],
    maxTurns: 3,
    signal: new AbortController().signal,
    executeTool: makeExecutor(tracker),
    parallel: false,
  })) {
    // drain
  }
  assert.equal(tracker.max, 1);
});

test('general Task calls are not parallelised, explore ones are', async () => {
  const provider = new ScriptedProvider([
    toolTurn([
      { id: 'a', name: 'Task', input: { description: 'explore a', prompt: 'p', kind: 'explore' } },
      { id: 'b', name: 'Task', input: { description: 'explore b', prompt: 'p', kind: 'explore' } },
    ]),
    textTurn('done'),
  ]);
  const tracker = { active: 0, max: 0 };
  for await (const _event of runAgent({
    provider,
    model: 'm',
    system: 's',
    messages: baseMessages(),
    tools: [],
    maxTurns: 3,
    signal: new AbortController().signal,
    executeTool: makeExecutor(tracker, 30),
  })) {
    // drain
  }
  assert.equal(tracker.max, 2);

  const sequentialProvider = new ScriptedProvider([
    toolTurn([
      { id: 'a', name: 'Task', input: { description: 'edit a', prompt: 'p', kind: 'general' } },
      { id: 'b', name: 'Read', input: { file_path: 'a.ts' } },
    ]),
    textTurn('done'),
  ]);
  const tracker2 = { active: 0, max: 0 };
  for await (const _event of runAgent({
    provider: sequentialProvider,
    model: 'm',
    system: 's',
    messages: baseMessages(),
    tools: [],
    maxTurns: 3,
    signal: new AbortController().signal,
    executeTool: makeExecutor(tracker2),
  })) {
    // drain
  }
  assert.equal(tracker2.max, 1);
});

test('runSubagent returns the final report and counts tools', async () => {
  const provider = new ScriptedProvider([
    toolTurn([{ id: 'r1', name: 'Read', input: { file_path: 'src/a.ts' } }]),
    textTurn('The auth flow lives in src/auth.ts; token refresh is in refresh().'),
  ]);
  const seen: string[] = [];
  const result = await runSubagent(
    {
      provider,
      model: 'm',
      system: 'parent',
      tools: [{ name: 'Read', description: 'Read a file', input_schema: { type: 'object', properties: {} } }],
      signal: new AbortController().signal,
      maxTurns: 5,
      executeTool: async (call) => {
        seen.push(call.name);
        return { call, durationMs: 1, denied: false, result: { output: 'file body', summary: 'ok' } };
      },
    },
    { description: 'find auth', prompt: 'Where is the auth flow?', kind: 'explore' },
  );
  assert.deepEqual(seen, ['Read']);
  assert.equal(result.toolCalls, 1);
  assert.equal(result.turns, 2);
  assert.match(result.output, /src\/auth\.ts/);
  assert.match(result.output, /refresh/);
});

test('Task tool calls the injected subagent runner', async () => {
  const requests: SubagentRequest[] = [];
  const ctx: ToolContext = {
    cwd: tmpdir(),
    home: tmpdir(),
    signal: new AbortController().signal,
    sessionId: 'test',
    config: { ...DEFAULT_CONFIG },
    approve: async () => 'allow',
    recordEdit: () => {},
    setTodos: () => {},
    getTodos: () => [],
    runSubagent: async (request) => {
      requests.push(request);
      return {
        output: 'report',
        summary: '1 turn · 0 tools',
        display: { kind: 'subagent', description: request.description, agentKind: 'explore', turns: 1, toolCalls: 0, tokens: 12 },
      };
    },
  };
  const result = await taskTool.run(ctx, {
    description: 'map the repo',
    prompt: 'List the modules',
    kind: 'explore',
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.kind, 'explore');
  assert.match(result.output, /report/);
});

test('Task tool degrades gracefully without a runner', async () => {
  const ctx: ToolContext = {
    cwd: tmpdir(),
    home: tmpdir(),
    signal: new AbortController().signal,
    sessionId: 'test',
    config: { ...DEFAULT_CONFIG },
    approve: async () => 'allow',
    recordEdit: () => {},
    setTodos: () => {},
    getTodos: () => [],
  };
  const result = await taskTool.run(ctx, { description: 'x', prompt: 'y' });
  assert.equal(result.isError, true);
  assert.match(result.output, /not available/);
});

test('read-only override blocks writes for explore subagents', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-explore-'));
  const config: Config = { ...DEFAULT_CONFIG, permissions: { mode: 'yolo', allow: [], deny: [] } };
  const executor = createToolExecutor({
    cwd: dir,
    home: dir,
    sessionId: 'test',
    config,
    signal: new AbortController().signal,
    ask: async () => 'allow',
    recordEdit: () => {},
    setTodos: () => {},
    getTodos: () => [],
    subagentDepth: 1,
    permissionModeOverride: 'plan',
  });
  const executed = await executor({
    type: 'tool_use',
    id: 'w1',
    name: 'Write',
    input: { file_path: join(dir, 'x.txt'), content: 'nope' },
  });
  assert.equal(executed.denied, true);
  assert.match(executed.result.output, /plan mode/i);
  writeFileSync(join(dir, 'ok.txt'), 'ok');
});
