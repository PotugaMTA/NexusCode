/** OpenAI-compatible Chat Completions API (OpenAI, DeepSeek, Ollama,
 *  OpenRouter and any self-hosted /v1 endpoint). */
import type { Message } from '../core/messages.ts';
import { textOfBlocks, toolResults } from '../core/messages.ts';
import { readSse } from './sse.ts';
import { toProviderError, redactProviderMessage } from './anthropic.ts';
import { validateProviderURL } from '../core/provider-url.ts';
import {
  ProviderError,
  type ChatParams,
  type LlmProvider,
  type RemoteModel,
  type StopReason,
  type StreamEvent,
  type Usage,
} from './types.ts';

export interface OpenAiOptions {
  apiKey: string;
  baseURL: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  id?: string;
  label?: string;
}

interface PendingCall {
  id: string;
  name: string;
  args: string;
}

export class OpenAiProvider implements LlmProvider {
  readonly id: string;
  readonly label: string;
  private apiKey: string;
  private baseURL: string;
  private headers: Record<string, string>;
  private fetchImpl: typeof fetch;

  constructor(opts: OpenAiOptions) {
    this.id = opts.id ?? 'openai';
    this.label = opts.label ?? 'OpenAI';
    this.apiKey = opts.apiKey;
    this.baseURL = validateProviderURL(opts.baseURL);
    this.headers = opts.headers ?? {};
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async listModels(): Promise<RemoteModel[]> {
    const response = await this.fetchImpl(`${this.baseURL}/models`, {
      redirect: 'error',
      headers: { authorization: `Bearer ${this.apiKey}`, ...this.headers },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new ProviderError(`Could not list models (HTTP ${response.status})`, {
        status: response.status,
        retryable: false,
      });
    }
    const payload = (await response.json()) as any;
    const items = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : [];
    return items
      .map((item: any) =>
        typeof item === 'string'
          ? { id: item }
          : { id: String(item.id ?? item.name ?? ''), ...(item.name ? { label: String(item.name) } : {}) },
      )
      .filter((model: RemoteModel) => model.id !== '');
  }

  private convert(messages: Message[]): unknown[] {
    const out: Record<string, unknown>[] = [];
    for (const message of messages) {
      if (message.role === 'assistant') {
        const text = textOfBlocks(message.content).trim();
        const calls = message.content
          .filter((b) => b.type === 'tool_use')
          .map((b) => ({
            id: b.id,
            type: 'function',
            function: { name: b.name, arguments: JSON.stringify(b.input) },
          }));
        if (!text && !calls.length) continue;
        out.push({
          role: 'assistant',
          content: text || null,
          ...(calls.length ? { tool_calls: calls } : {}),
        });
      } else {
        for (const result of toolResults(message)) {
          out.push({
            role: 'tool',
            tool_call_id: result.tool_use_id,
            content: result.content || '(no output)',
          });
        }
        const text = textOfBlocks(message.content).trim();
        if (text) out.push({ role: 'user', content: text });
      }
    }
    return out;
  }

  async *chat(params: ChatParams): AsyncGenerator<StreamEvent, void, unknown> {
    const messages: unknown[] = [{ role: 'system', content: params.system }, ...this.convert(params.messages)];
    const reasoningModel = /^(o\d|gpt-5|deepseek-reasoner)/i.test(params.model);
    const body: Record<string, unknown> = {
      model: params.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (params.tools.length) {
      body.tools = params.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.input_schema,
        },
      }));
      body.tool_choice = 'auto';
    }
    if (params.maxTokens) {
      if (reasoningModel) body.max_completion_tokens = params.maxTokens;
      else body.max_tokens = params.maxTokens;
    }
    if (params.temperature !== null && params.temperature !== undefined && !reasoningModel) {
      body.temperature = params.temperature;
    }

    const response = await this.fetchImpl(`${this.baseURL}/chat/completions`, {
      redirect: 'error',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`,
        ...this.headers,
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw toProviderError(response.status, text, [this.apiKey, ...Object.values(this.headers)]);
    }
    if (!response.body) throw new ProviderError('The API returned an empty response body');

    const usage: Usage = { inputTokens: 0, outputTokens: 0 };
    const calls = new Map<number, PendingCall>();
    let stopReason: StopReason = 'end_turn';
    let sawUsage = false;

    for await (const event of readSse(response.body, params.signal)) {
      if (!event.data) continue;
      if (event.data === '[DONE]') break;
      let payload: any;
      try {
        payload = JSON.parse(event.data);
      } catch {
        continue;
      }
      if (payload.error) {
        throw new ProviderError(redactProviderMessage(payload.error.message ?? 'Provider error', [this.apiKey, ...Object.values(this.headers)]), { retryable: false });
      }
      if (payload.usage) {
        usage.inputTokens = payload.usage.prompt_tokens ?? usage.inputTokens;
        usage.outputTokens = payload.usage.completion_tokens ?? usage.outputTokens;
        if (payload.usage.prompt_cache_hit_tokens) usage.cacheReadTokens = payload.usage.prompt_cache_hit_tokens;
        if (payload.usage.prompt_tokens_details?.cached_tokens) {
          usage.cacheReadTokens = payload.usage.prompt_tokens_details.cached_tokens;
        }
        sawUsage = true;
      }
      const choice = payload.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (delta.content) yield { type: 'text', text: delta.content };
      if (delta.reasoning_content) yield { type: 'reasoning', text: delta.reasoning_content };
      else if (delta.reasoning) yield { type: 'reasoning', text: delta.reasoning };
      for (const call of delta.tool_calls ?? []) {
        const index = call.index ?? 0;
        const existing = calls.get(index) ?? { id: '', name: '', args: '' };
        if (call.id) existing.id = call.id;
        if (call.function?.name) existing.name = call.function.name;
        if (call.function?.arguments) existing.args += call.function.arguments;
        calls.set(index, existing);
      }
      if (choice.finish_reason) {
        stopReason =
          choice.finish_reason === 'tool_calls'
            ? 'tool_use'
            : choice.finish_reason === 'length'
              ? 'max_tokens'
              : 'end_turn';
      }
    }

    for (const [, call] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
      if (!call.name) continue;
      yield {
        type: 'tool_call',
        id: call.id || `call_${Math.random().toString(36).slice(2, 10)}`,
        name: call.name,
        input: safeArgs(call.args),
      };
    }
    if (!sawUsage) {
      yield { type: 'warning', message: 'usage not reported by provider' };
    }
    yield { type: 'usage', usage };
    yield { type: 'stop', reason: stopReason };
  }
}

function safeArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { __raw: raw };
  }
}
