/** Anthropic Messages API (streaming). */
import type { Message } from '../core/messages.ts';
import { textOfBlocks, toolResults } from '../core/messages.ts';
import { readSse } from './sse.ts';
import { validateProviderURL } from '../core/provider-url.ts';
import {
  ProviderError,
  statusRetryable,
  type ChatParams,
  type LlmProvider,
  type RemoteModel,
  type StopReason,
  type StreamEvent,
  type Usage,
} from './types.ts';

const API_VERSION = '2023-06-01';

export interface AnthropicOptions {
  apiKey: string;
  baseURL?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

interface AnthropicBlockStart {
  type: string;
  id?: string;
  name?: string;
}

export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic';
  readonly label = 'Anthropic';
  private apiKey: string;
  private baseURL: string;
  private headers: Record<string, string>;
  private fetchImpl: typeof fetch;

  constructor(opts: AnthropicOptions) {
    this.apiKey = opts.apiKey;
    this.baseURL = validateProviderURL(opts.baseURL ?? 'https://api.anthropic.com');
    this.headers = opts.headers ?? {};
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async listModels(): Promise<RemoteModel[]> {
    const response = await this.fetchImpl(`${this.baseURL}/v1/models?limit=100`, {
      redirect: 'error',
      headers: { 'x-api-key': this.apiKey, 'anthropic-version': API_VERSION, ...this.headers },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw toProviderError(response.status, await response.text().catch(() => ''), [this.apiKey, ...Object.values(this.headers)]);
    const payload = (await response.json()) as any;
    return (payload?.data ?? [])
      .map((model: any) => ({ id: String(model.id ?? ''), ...(model.display_name ? { label: String(model.display_name) } : {}) }))
      .filter((model: RemoteModel) => model.id !== '');
  }

  private convert(messages: Message[]): unknown[] {
    return messages
      .map((message) => {
        const blocks: Record<string, unknown>[] = [];
        for (const block of message.content) {
          if (block.type === 'text') {
            if (block.text.trim() !== '') blocks.push({ type: 'text', text: block.text });
          } else if (block.type === 'tool_use') {
            blocks.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
          } else if (block.type === 'tool_result') {
            blocks.push({
              type: 'tool_result',
              tool_use_id: block.tool_use_id,
              content: block.content || '(no output)',
              ...(block.is_error ? { is_error: true } : {}),
            });
          }
        }
        if (!blocks.length) return null;
        return { role: message.role, content: blocks };
      })
      .filter(Boolean);
  }

  async *chat(params: ChatParams): AsyncGenerator<StreamEvent, void, unknown> {
    const body: Record<string, unknown> = {
      model: params.model,
      max_tokens: params.maxTokens ?? 8192,
      system: params.system,
      messages: this.convert(params.messages),
      stream: true,
    };
    if (params.tools.length) {
      body.tools = params.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.input_schema,
      }));
    }
    if (params.temperature !== null && params.temperature !== undefined) {
      body.temperature = params.temperature;
    }

    const response = await this.fetchImpl(`${this.baseURL}/v1/messages`, {
      redirect: 'error',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': API_VERSION,
        ...this.headers,
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw toProviderError(response.status, text, [this.apiKey, ...Object.values(this.headers)]);
    }
    if (!response.body) throw new ProviderError('Anthropic returned an empty response body');

    const usage: Usage = { inputTokens: 0, outputTokens: 0 };
    const blocks = new Map<number, { type: string; id?: string; name?: string; json: string }>();
    let stopReason: StopReason = 'end_turn';
    let sawStop = false;

    for await (const event of readSse(response.body, params.signal)) {
      if (!event.data || event.data === '[DONE]') continue;
      let payload: any;
      try {
        payload = JSON.parse(event.data);
      } catch {
        continue;
      }
      switch (payload.type) {
        case 'message_start': {
          const u = payload.message?.usage ?? {};
          usage.inputTokens = u.input_tokens ?? 0;
          if (u.cache_read_input_tokens) usage.cacheReadTokens = u.cache_read_input_tokens;
          if (u.cache_creation_input_tokens) usage.cacheWriteTokens = u.cache_creation_input_tokens;
          break;
        }
        case 'content_block_start': {
          const cb = payload.content_block as AnthropicBlockStart;
          blocks.set(payload.index, {
            type: cb.type,
            ...(cb.id ? { id: cb.id } : {}),
            ...(cb.name ? { name: cb.name } : {}),
            json: '',
          });
          break;
        }
        case 'content_block_delta': {
          const delta = payload.delta ?? {};
          const current = blocks.get(payload.index);
          if (delta.type === 'text_delta' && delta.text) {
            yield { type: 'text', text: delta.text };
          } else if (delta.type === 'thinking_delta' && delta.thinking) {
            yield { type: 'reasoning', text: delta.thinking };
          } else if (delta.type === 'input_json_delta' && current) {
            current.json += delta.partial_json ?? '';
          }
          break;
        }
        case 'content_block_stop': {
          const block = blocks.get(payload.index);
          if (block?.type === 'tool_use' && block.id && block.name) {
            yield {
              type: 'tool_call',
              id: block.id,
              name: block.name,
              input: safeJson(block.json),
            };
            stopReason = 'tool_use';
          }
          break;
        }
        case 'message_delta': {
          if (payload.delta?.stop_reason) {
            stopReason = mapStop(payload.delta.stop_reason);
            if (stopReason === 'tool_use') stopReason = 'tool_use';
          }
          if (payload.usage?.output_tokens !== undefined) {
            usage.outputTokens = payload.usage.output_tokens;
          }
          break;
        }
        case 'message_stop':
          sawStop = true;
          break;
        case 'error': {
          const message = payload.error?.message ?? 'Anthropic returned an error';
          throw new ProviderError(redactProviderMessage(message, [this.apiKey, ...Object.values(this.headers)]), { status: 500, retryable: false });
        }
        default:
          break;
      }
    }

    yield { type: 'usage', usage };
    yield { type: 'stop', reason: sawStop ? stopReason : stopReason };
  }
}

function safeJson(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function mapStop(reason: string): StopReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'stop_sequence':
      return 'stop_sequence';
    case 'refusal':
      return 'refusal';
    default:
      return 'end_turn';
  }
}

export function toProviderError(status: number, body: string, secrets: string[] = []): ProviderError {
  let message = body;
  try {
    const parsed = JSON.parse(body);
    message = parsed.error?.message ?? parsed.message ?? message;
  } catch {
    /* keep raw text */
  }
  message = redactProviderMessage(message, secrets);
  const hint =
    status === 401
      ? 'Check your API key with `nexuscode auth status`.'
      : status === 404
        ? 'The model or endpoint was not found — check `nexuscode models`.'
        : status === 429
          ? 'Rate limited. NexusCode will retry.'
          : status === 400
            ? 'The request was rejected. Check the model name and tool schemas.'
            : '';
  return new ProviderError(`${message}${hint ? `\n  ${hint}` : ''}`, {
    status,
    retryable: statusRetryable(status),
  });
}

export function redactProviderMessage(value: unknown, secrets: string[]): string {
  let message = String(value);
  for (const secret of secrets) if (secret) message = message.split(secret).join('[redacted]');
  return message.slice(0, 600).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
}

export { textOfBlocks, toolResults };
