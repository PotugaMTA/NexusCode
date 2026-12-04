/** Context compaction: replace older turns with a factual handoff summary. */
import { estimateMessagesTokens, renderMessageText, textOf, toolResults, userMessage, type Message } from './messages.ts';
import { buildCompactionPrompt } from './prompt.ts';
import type { LlmProvider } from '../llm/types.ts';

export interface CompactOptions {
  messages: Message[];
  provider: LlmProvider;
  model: string;
  keepRecent?: number;
  signal?: AbortSignal;
  maxTranscriptChars?: number;
}

export interface CompactResult {
  ok: boolean;
  messages: Message[];
  before: number;
  after: number;
  summary?: string;
  error?: string;
}

/**
 * Find a safe split point: a text-only user message when possible, otherwise
 * any message that does not carry tool results, so a split can never orphan a
 * tool_use inside the kept window. Returns 0 when there is nothing to split,
 * which callers read as "nothing old enough to compact".
 */
export function findSplitIndex(messages: Message[], keepRecent: number): number {
  const target = Math.max(1, messages.length - keepRecent);
  const start = Math.min(target, messages.length - 1);
  for (let i = start; i > 0; i -= 1) {
    const message = messages[i]!;
    if (message.role !== 'user') continue;
    if (toolResults(message).length > 0) continue;
    if (textOf(message).trim() === '') continue;
    return i;
  }
  for (let i = start; i > 0; i -= 1) {
    const message = messages[i]!;
    if (message.role === 'user' && toolResults(message).length > 0) continue;
    return i;
  }
  return 0;
}

export async function compactConversation(options: CompactOptions): Promise<CompactResult> {
  const before = estimateMessagesTokens(options.messages);
  const keepRecent = options.keepRecent ?? 6;
  const split = findSplitIndex(options.messages, keepRecent);
  const older = split > 0 ? options.messages.slice(0, split) : [];
  const recent = split > 0 ? options.messages.slice(split) : options.messages;
  if (!older.length) {
    return { ok: false, messages: options.messages, before, after: before, error: 'Nothing old enough to compact.' };
  }

  const maxChars = options.maxTranscriptChars ?? 120_000;
  let transcript = older.map(renderMessageText).join('\n\n');
  if (transcript.length > maxChars) {
    transcript = `${transcript.slice(0, maxChars * 0.6)}\n\n[… middle of transcript omitted …]\n\n${transcript.slice(-maxChars * 0.4)}`;
  }

  let summary = '';
  try {
    const generator = options.provider.chat({
      model: options.model,
      system: buildCompactionPrompt(),
      messages: [userMessage(`Transcript to summarise:\n\n${transcript}`)],
      tools: [],
      maxTokens: 2500,
      temperature: 0,
      signal: options.signal,
    });
    for await (const event of generator) {
      if (event.type === 'text') summary += event.text;
    }
  } catch (error) {
    return {
      ok: false,
      messages: options.messages,
      before,
      after: before,
      error: `Compaction failed: ${(error as Error).message}`,
    };
  }

  summary = summary.trim();
  if (!summary) {
    return { ok: false, messages: options.messages, before, after: before, error: 'The model returned an empty summary.' };
  }

  const summaryMessage = userMessage(
    `[Context compacted — summary of the earlier conversation]\n\n${summary}\n\n` +
      '[Continue from here. Treat the summary as established fact; do not redo work it says is finished.]',
  );
  const messages = [summaryMessage, ...recent];
  return {
    ok: true,
    messages,
    before,
    after: estimateMessagesTokens(messages),
    summary,
  };
}
