/**
 * Scripted provider. Powers `nexuscode demo`, offline screenshots and tests:
 * it streams canned assistant turns that make real tool calls.
 */
import {
  ProviderError,
  type ChatParams,
  type LlmProvider,
  type StopReason,
  type StreamEvent,
  type Usage,
} from './types.ts';

export interface MockToolCall {
  name: string;
  input: Record<string, unknown>;
  id?: string;
}

export interface MockTurn {
  text?: string;
  reasoning?: string;
  toolCalls?: MockToolCall[];
  stop?: StopReason;
}

export interface MockOptions {
  turns: MockTurn[];
  delayMs?: number;
  /** Fall through to this text when the script runs out. */
  fallback?: string;
}

export class MockProvider implements LlmProvider {
  readonly id = 'mock';
  readonly label = 'Mock (offline)';
  private turns: MockTurn[];
  private index = 0;
  private delayMs: number;
  private fallback: string;

  constructor(opts: MockOptions) {
    this.turns = opts.turns;
    this.delayMs = opts.delayMs ?? 0;
    this.fallback = opts.fallback ?? 'Done. Nothing else to do.';
  }

  async *chat(params: ChatParams): AsyncGenerator<StreamEvent, void, unknown> {
    const lastUser = [...params.messages].reverse().find((message) => message.role === 'user');
    const echo = lastUser
      ? lastUser.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join(' ')
          .trim()
      : '';
    const turn: MockTurn =
      this.turns[this.index] ??
      (echo
        ? {
            text: `Mock backend online. You said: "${echo.slice(0, 80)}"\n\nNo model is wired up yet — run \`/login\` or \`nexuscode auth login\` to connect a real provider.`,
          }
        : { text: this.fallback });
    this.index += 1;

    const sleep = async (ms: number) => {
      if (ms <= 0) return;
      if (params.signal?.aborted) throw new ProviderError('Aborted', { retryable: false });
      await new Promise((resolve) => setTimeout(resolve, ms));
    };

    if (turn.reasoning) {
      for (const chunk of chunkText(turn.reasoning, 24)) {
        if (params.signal?.aborted) throw new Error('aborted');
        await sleep(this.delayMs / 2);
        yield { type: 'reasoning', text: chunk };
      }
    }

    if (turn.text) {
      for (const chunk of chunkText(turn.text, 18)) {
        if (params.signal?.aborted) throw new Error('aborted');
        await sleep(this.delayMs);
        yield { type: 'text', text: chunk };
      }
    }

    for (const call of turn.toolCalls ?? []) {
      await sleep(this.delayMs);
      yield {
        type: 'tool_call',
        id: call.id ?? `toolu_${Math.random().toString(36).slice(2, 12)}`,
        name: call.name,
        input: call.input,
      };
    }

    const estimated: Usage = {
      inputTokens: Math.ceil(params.messages.length * 24 + params.system.length / 4),
      outputTokens: Math.ceil(((turn.text?.length ?? 0) + 120) / 4),
    };
    yield { type: 'usage', usage: estimated };
    yield { type: 'stop', reason: turn.stop ?? (turn.toolCalls?.length ? 'tool_use' : 'end_turn') };
  }
}

function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks.length ? chunks : [''];
}
