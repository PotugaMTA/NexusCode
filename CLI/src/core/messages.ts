/** Conversation model shared by every provider and by session storage. */

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

export type Block = TextBlock | ToolUseBlock | ToolResultBlock;

export interface Message {
  role: 'user' | 'assistant';
  content: Block[];
  /** UI-only: reasoning streamed by reasoning models. Never sent back. */
  reasoning?: string;
  ts?: number;
}

export function userMessage(text: string): Message {
  return { role: 'user', content: [{ type: 'text', text }], ts: Date.now() };
}

export function assistantMessage(content: Block[], reasoning?: string): Message {
  return { role: 'assistant', content, ...(reasoning ? { reasoning } : {}), ts: Date.now() };
}

export function toolResultMessage(results: ToolResultBlock[]): Message {
  return { role: 'user', content: results, ts: Date.now() };
}

export function textOf(message: Message): string {
  return message.content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

export function textOfBlocks(blocks: Block[]): string {
  return blocks
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

export function toolUses(message: Message): ToolUseBlock[] {
  return message.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
}

export function toolResults(message: Message): ToolResultBlock[] {
  return message.content.filter((b): b is ToolResultBlock => b.type === 'tool_result');
}

/** Full transcript of a message for token estimation and export. */
export function renderMessageText(message: Message): string {
  return message.content
    .map((block) => {
      if (block.type === 'text') return block.text;
      if (block.type === 'tool_use') return `[tool ${block.name}] ${JSON.stringify(block.input)}`;
      return `[result${block.is_error ? ' error' : ''}] ${block.content}`;
    })
    .join('\n');
}

export function estimateMessagesTokens(messages: Message[]): number {
  let chars = 0;
  for (const message of messages) chars += renderMessageText(message).length + 16;
  return Math.ceil(chars / 3.6);
}

/** Stable short id for tool calls and sessions. */
export function shortId(prefix = ''): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 8; i += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return prefix ? `${prefix}_${out}` : out;
}

export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.7);
  const tail = max - head;
  return `${text.slice(0, head)}\n… [${text.length - max} characters omitted] …\n${text.slice(-tail)}`;
}
