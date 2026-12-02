/** Provider contract: one interface, every model backend. */
import type { Message } from '../core/messages.ts';

export interface ToolSchema {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export interface ChatParams {
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSchema[];
  maxTokens?: number;
  temperature?: number | null;
  signal?: AbortSignal;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | 'aborted' | 'refusal';

export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'usage'; usage: Usage }
  | { type: 'stop'; reason: StopReason }
  | { type: 'warning'; message: string };

export interface RemoteModel {
  id: string;
  label?: string;
}

export interface LlmProvider {
  readonly id: string;
  readonly label: string;
  chat(params: ChatParams): AsyncGenerator<StreamEvent, void, unknown>;
  /** Ask the backend which models it currently serves (optional). */
  listModels?(): Promise<RemoteModel[]>;
}

export class ProviderError extends Error {
  readonly retryable: boolean;
  readonly status?: number;

  constructor(message: string, options: { retryable?: boolean; status?: number } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.retryable = options.retryable ?? false;
    this.status = options.status;
  }
}

export function statusRetryable(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}
