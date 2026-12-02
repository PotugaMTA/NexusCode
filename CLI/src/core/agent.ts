/**
 * The agent loop: stream the model, run the tools it asks for, feed results
 * back, repeat. Pure orchestration — the UI supplies rendering and approvals.
 */
import { assistantMessage, textOfBlocks, toolResultMessage, type Block, type Message, type ToolResultBlock, type ToolUseBlock } from './messages.ts';
import { parseRule } from './permissions.ts';
import { resultText, type ToolResult } from '../tools/types.ts';
import { getTool } from '../tools/index.ts';
import { ProviderError, type LlmProvider, type StopReason, type ToolSchema, type Usage } from '../llm/types.ts';
import type { ToolExecutor } from './tool-runner.ts';

export type AgentEvent =
  | { type: 'turn_start'; turn: number }
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_use'; call: ToolUseBlock }
  | { type: 'tool_result'; call: ToolUseBlock; result: ToolResult; durationMs: number; denied: boolean }
  | { type: 'usage'; usage: Usage }
  | { type: 'warning'; message: string }
  | { type: 'error'; message: string }
  | { type: 'stop'; reason: StopReason }
  | { type: 'max_turns' };

export interface AgentRunOptions {
  provider: LlmProvider;
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSchema[];
  maxTurns: number;
  maxTokens?: number;
  temperature?: number | null;
  signal: AbortSignal;
  executeTool: ToolExecutor;
  /** Called after a turn to give the caller a chance to compact. */
  beforeTurn?: (turn: number, messages: Message[]) => Promise<void>;
  retries?: number;
  /** Run independent read-only tools / explore subagents concurrently. */
  parallel?: boolean;
  maxConcurrency?: number;
}

/** Safe to run next to other calls: pure reads and read-only subagents. */
export function canRunInParallel(call: ToolUseBlock): boolean {
  if (call.name === 'Task') return (call.input.kind ?? 'general') === 'explore';
  const tool = getTool(call.name);
  return tool?.readOnly === true && tool.category !== 'meta';
}

export async function* runAgent(options: AgentRunOptions): AsyncGenerator<AgentEvent, void, unknown> {
  const messages = options.messages;
  const localChat = options.provider.id === 'nexuslocal';
  const maxAttempts = Math.max(1, (options.retries ?? 2) + 1);

  for (let turn = 1; turn <= options.maxTurns; turn += 1) {
    if (options.signal.aborted) {
      yield { type: 'stop', reason: 'aborted' };
      return;
    }
    await options.beforeTurn?.(turn, messages);
    yield { type: 'turn_start', turn };

    const blocks: Block[] = [];
    const toolCalls: ToolUseBlock[] = [];
    let text = '';
    let reasoning = '';
    let stop: StopReason = 'end_turn';
    let usage: Usage | null = null;
    let attempt = 0;

    for (;;) {
      try {
        const stream = options.provider.chat({
          model: options.model,
          system: options.system,
          messages,
          tools: localChat ? [] : options.tools,
          maxTokens: localChat ? Math.min(options.maxTokens ?? 160, 256) : options.maxTokens,
          temperature: options.temperature,
          signal: options.signal,
        });
        for await (const event of stream) {
          switch (event.type) {
            case 'text':
              text += event.text;
              yield { type: 'text', delta: event.text };
              break;
            case 'reasoning':
              reasoning += event.text;
              yield { type: 'reasoning', delta: event.text };
              break;
            case 'tool_call': {
              if (localChat) throw new ProviderError('Nexus Local aceita apenas respostas de texto.');
              const call: ToolUseBlock = {
                type: 'tool_use',
                id: event.id,
                name: event.name,
                input: event.input,
              };
              toolCalls.push(call);
              blocks.push(call);
              break;
            }
            case 'usage':
              usage = event.usage;
              yield { type: 'usage', usage: event.usage };
              break;
            case 'stop':
              stop = event.reason;
              break;
            case 'warning':
              yield { type: 'warning', message: event.message };
              break;
            default:
              break;
          }
        }
        break;
      } catch (error) {
        if (options.signal.aborted) {
          yield { type: 'stop', reason: 'aborted' };
          return;
        }
        const retryable = error instanceof ProviderError && error.retryable;
        if (retryable && attempt < maxAttempts - 1) {
          attempt += 1;
          const wait = 900 * attempt;
          yield {
            type: 'warning',
            message: `${(error as Error).message.split('\n')[0]} — retrying in ${(wait / 1000).toFixed(1)}s (${attempt}/${maxAttempts - 1})`,
          };
          await delay(wait, options.signal);
          continue;
        }
        yield { type: 'error', message: (error as Error).message };
        return;
      }
    }

    if (text.trim() !== '') {
      blocks.unshift({ type: 'text', text });
    }
    if (blocks.length) {
      messages.push(assistantMessage(blocks, reasoning || undefined));
    }

    if (options.signal.aborted) {
      yield { type: 'stop', reason: 'aborted' };
      return;
    }

    if (!toolCalls.length) {
      if (stop === 'tool_use') stop = 'end_turn';
      yield { type: 'stop', reason: stop };
      return;
    }

    const results: ToolResultBlock[] = [];
    const parallel =
      options.parallel !== false &&
      toolCalls.length > 1 &&
      toolCalls.every((call) => canRunInParallel(call));

    if (parallel) {
      const limit = Math.max(1, Math.min(8, options.maxConcurrency ?? 4));
      for (let start = 0; start < toolCalls.length; start += limit) {
        const batch = toolCalls.slice(start, start + limit);
        for (const call of batch) yield { type: 'tool_use', call };
        const executedBatch = await Promise.all(batch.map((call) => options.executeTool(call)));
        for (const executed of executedBatch) {
          yield {
            type: 'tool_result',
            call: executed.call,
            result: executed.result,
            durationMs: executed.durationMs,
            denied: executed.denied,
          };
          results.push({
            type: 'tool_result',
            tool_use_id: executed.call.id,
            content: resultText(executed.result),
            is_error: executed.result.isError || undefined,
          });
        }
      }
    } else {
      for (const call of toolCalls) {
        if (options.signal.aborted) {
          results.push({
            type: 'tool_result',
            tool_use_id: call.id,
            content: 'Interrupted before this tool ran.',
            is_error: true,
          });
          continue;
        }
        yield { type: 'tool_use', call };
        const executed = await options.executeTool(call);
        yield {
          type: 'tool_result',
          call,
          result: executed.result,
          durationMs: executed.durationMs,
          denied: executed.denied,
        };
        results.push({
          type: 'tool_result',
          tool_use_id: call.id,
          content: resultText(executed.result),
          is_error: executed.result.isError || undefined,
        });
      }
    }
    messages.push(toolResultMessage(results));

    if (options.signal.aborted) {
      yield { type: 'stop', reason: 'aborted' };
      return;
    }
  }

  yield { type: 'max_turns' };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    // A pending retry must keep the process alive, including in print mode.
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

/** True when the last message is an assistant text reply (nothing pending). */
export function isIdle(messages: Message[]): boolean {
  const last = messages[messages.length - 1];
  if (!last) return true;
  return last.role === 'assistant' && textOfBlocks(last.content).trim() !== '';
}

/** Sum usage and cost across events. */
export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

export { parseRule };
