import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgent, isIdle } from '../src/core/agent.ts';
import type { Message, ToolUseBlock } from '../src/core/messages.ts';
import { ProviderError, type ChatParams, type LlmProvider, type StreamEvent } from '../src/llm/types.ts';
import type { ToolResult } from '../src/tools/types.ts';
import type { ToolExecutor } from '../src/core/tool-runner.ts';
import { MarkdownStream, renderMarkdown } from '../src/ui/markdown.ts';
import { AnthropicProvider } from '../src/llm/anthropic.ts';
import { OpenAiProvider } from '../src/llm/openai.ts';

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

function textOnly(text: string) {
  return async function* () {
    yield { type: 'text', text } as const;
    yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 2 } } as const;
    yield { type: 'stop', reason: 'end_turn' } as const;
  };
}

const noopExecutor: ToolExecutor = async (call) => ({
  call,
  durationMs: 1,
  denied: false,
  result: { output: 'ok', summary: 'ok' },
});

async function collect(gen: AsyncGenerator<any>): Promise<any[]> {
  const events = [];
  for await (const event of gen) events.push(event);
  return events;
}

test('agent appends assistant messages and stops on end_turn', async () => {
  const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }];
  const provider = new ScriptedProvider([textOnly('hello')]);
  const events = await collect(
    runAgent({
      provider,
      model: 'm',
      system: 's',
      messages,
      tools: [],
      maxTurns: 3,
      signal: new AbortController().signal,
      executeTool: noopExecutor,
    }),
  );
  assert.equal(events.some((e) => e.type === 'stop' && e.reason === 'end_turn'), true);
  assert.equal(messages.length, 2);
  assert.equal(messages[1]!.role, 'assistant');
  assert.deepEqual(messages[1]!.content[0], { type: 'text', text: 'hello' });
});

test('agent executes tool calls and feeds results back', async () => {
  const toolCall = { id: 't1', name: 'Read', input: { file_path: 'a.ts' } };
  const provider = new ScriptedProvider([
    async function* () {
      yield { type: 'text', text: 'let me look' } as const;
      yield { type: 'tool_call', ...toolCall } as const;
      yield { type: 'stop', reason: 'tool_use' } as const;
    },
    async function* () {
      yield { type: 'text', text: 'done' } as const;
      yield { type: 'stop', reason: 'end_turn' } as const;
    },
  ]);

  const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'read a.ts' }] }];
  const seen: ToolUseBlock[] = [];
  const executor: ToolExecutor = async (call) => {
    seen.push(call);
    return {
      call,
      durationMs: 2,
      denied: false,
      result: { output: 'file body', summary: '1 line' } satisfies ToolResult,
    };
  };

  const events = await collect(
    runAgent({
      provider,
      model: 'm',
      system: 's',
      messages,
      tools: [],
      maxTurns: 4,
      signal: new AbortController().signal,
      executeTool: executor,
    }),
  );

  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.name, 'Read');
  assert.equal(events.filter((e) => e.type === 'tool_result').length, 1);
  assert.equal(messages.length, 4);
  const toolResult = messages[2]!.content[0]!;
  assert.equal(toolResult.type, 'tool_result');
  assert.equal(toolResult.type === 'tool_result' && toolResult.content, 'file body');
  assert.equal(messages[2]!.role, 'user');
  assert.equal(messages[3]!.role, 'assistant');
  assert.equal(isIdle(messages), true);
});

test('agent retries retryable provider errors', async () => {
  let attempt = 0;
  const provider = new ScriptedProvider([
    async function* () {
      attempt += 1;
      throw new ProviderError('rate limited', { status: 429, retryable: true });
      yield { type: 'stop', reason: 'end_turn' } as const;
    },
    async function* () {
      attempt += 1;
      yield { type: 'text', text: 'recovered' } as const;
      yield { type: 'stop', reason: 'end_turn' } as const;
    },
  ]);

  const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }];
  const events = await collect(
    runAgent({
      provider,
      model: 'm',
      system: 's',
      messages,
      tools: [],
      maxTurns: 2,
      signal: new AbortController().signal,
      executeTool: noopExecutor,
    }),
  );
  assert.equal(attempt, 2);
  assert.equal(events.some((e) => e.type === 'warning'), true);
  assert.equal(events.some((e) => e.type === 'error'), false);
});

test('agent surfaces non-retryable errors and stops', async () => {
  const provider = new ScriptedProvider([
    async function* () {
      throw new ProviderError('bad key', { status: 401, retryable: false });
      yield { type: 'stop', reason: 'end_turn' } as const;
    },
  ]);
  const events = await collect(
    runAgent({
      provider,
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      maxTurns: 2,
      signal: new AbortController().signal,
      executeTool: noopExecutor,
    }),
  );
  const error = events.find((e) => e.type === 'error');
  assert.ok(error);
  assert.match(error.message, /bad key/);
});

test('agent stops when aborted', async () => {
  const controller = new AbortController();
  const provider = new ScriptedProvider([
    async function* () {
      controller.abort();
      yield { type: 'text', text: 'partial' } as const;
      yield { type: 'stop', reason: 'end_turn' } as const;
    },
  ]);
  const events = await collect(
    runAgent({
      provider,
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
      maxTurns: 2,
      signal: controller.signal,
      executeTool: noopExecutor,
    }),
  );
  assert.equal(events.some((e) => e.type === 'stop' && e.reason === 'aborted'), true);
});

test('markdown streaming equals one-shot rendering', () => {
  const text = '# Title\n\nSome **bold** and `code` with a [link](https://example.com).\n\n```ts\nconst a = 1;\n```\n\n- one\n- two\n';
  const oneShot = renderMarkdown(text, 60);

  const parts: string[] = [];
  const stream = new MarkdownStream((chunk) => parts.push(chunk), { width: 60 });
  for (let i = 0; i < text.length; i += 5) stream.push(text.slice(i, i + 5));
  stream.end();
  const chunked = parts.join('').replace(/\n$/, '');
  assert.equal(chunked, oneShot);
});

test('markdown lines never exceed the width', () => {
  const text = 'A paragraph that is definitely long enough to wrap more than once at this width, with words and things.';
  const out = renderMarkdown(text, 32);
  for (const line of out.split('\n')) {
    // Strip ANSI before measuring.
    const visible = line.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
    assert.ok(visible.length <= 32, `line too wide (${visible.length}): ${visible}`);
  }
});

test('markdown renders fences as a labelled block and hides backticks', () => {
  const out = renderMarkdown('```py\nprint("hi")\n```', 60);
  assert.doesNotMatch(out, /```/);
  assert.match(out, /py/);
  assert.match(out, /print/);
});

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('anthropic provider parses text, tool calls and usage', async () => {
  let captured: { url: string; init: RequestInit } | null = null;
  const body = [
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"Read"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"file_path\\":\\"a.ts\\"}"}}\n\n',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ];

  const provider = new AnthropicProvider({
    apiKey: 'test-key',
    fetchImpl: (async (url: string, init: RequestInit) => {
      captured = { url, init };
      return sseResponse(body);
    }) as unknown as typeof fetch,
  });

  const events = [];
  for await (const event of provider.chat({
    model: 'claude-sonnet-4-5',
    system: 'sys',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'read' }] }],
    tools: [],
    maxTokens: 100,
  })) {
    events.push(event);
  }

  assert.equal(events.find((e) => e.type === 'text')?.text, 'Hi');
  const call = events.find((e) => e.type === 'tool_call');
  assert.equal(call?.name, 'Read');
  assert.deepEqual(call?.input, { file_path: 'a.ts' });
  assert.equal(events.find((e) => e.type === 'stop')?.reason, 'tool_use');
  const usageEvent = events.find((e) => e.type === 'usage');
  assert.equal(usageEvent?.usage.inputTokens, 12);
  assert.equal(usageEvent?.usage.outputTokens, 5);
  assert.ok(captured!.url.endsWith('/v1/messages'));
  assert.equal((captured!.init.headers as Record<string, string>)['x-api-key'], 'test-key');
});

test('anthropic provider raises a helpful error on 401', async () => {
  const provider = new AnthropicProvider({
    apiKey: 'bad',
    fetchImpl: (async () =>
      new Response(JSON.stringify({ error: { message: 'invalid api key' } }), { status: 401 })) as unknown as typeof fetch,
  });
  await assert.rejects(async () => {
    for await (const _event of provider.chat({
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [],
    })) {
      // drain
    }
  }, /invalid api key/);
});

test('openai provider accumulates streamed tool arguments', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Sure"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"Read","arguments":"{\\"file_"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"path\\":\\"a.ts\\"}"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n',
    'data: [DONE]\n\n',
  ];
  let captured: RequestInit | null = null;
  const provider = new OpenAiProvider({
    apiKey: 'k',
    baseURL: 'https://example.test/v1',
    fetchImpl: (async (_url: string, init: RequestInit) => {
      captured = init;
      return sseResponse(chunks);
    }) as unknown as typeof fetch,
  });

  const events = [];
  for await (const event of provider.chat({
    model: 'gpt-5',
    system: 'sys',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'read' }] }],
    tools: [{ name: 'Read', description: 'read', input_schema: { type: 'object', properties: {} } }],
  })) {
    events.push(event);
  }

  const call = events.find((e) => e.type === 'tool_call');
  assert.equal(call?.name, 'Read');
  assert.deepEqual(call?.input, { file_path: 'a.ts' });
  const stop = events.find((e) => e.type === 'stop');
  assert.equal(stop?.reason, 'tool_use');
  const body = JSON.parse(String(captured!.body));
  assert.equal(body.model, 'gpt-5');
  assert.equal(body.tools[0].function.name, 'Read');
  assert.equal(body.messages[0].role, 'system');
});
