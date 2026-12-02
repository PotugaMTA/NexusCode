/** Task: hand a scoped job to a subagent with its own context. */
import type { Tool, ToolResult } from './types.ts';

export interface TaskInput extends Record<string, unknown> {
  description: string;
  prompt: string;
  kind?: 'explore' | 'general';
}

export const taskTool: Tool<TaskInput> = {
  name: 'Task',
  description:
    'Launch a subagent for a self-contained job. It gets its own context, so long searches and side-quests do ' +
    'not bloat the main conversation; you receive only its final report. Use kind:"explore" for read-only ' +
    'investigation (safe to run in parallel) and kind:"general" when it must make changes. Describe the task in ' +
    'description and give it the full instructions in prompt.',
  category: 'meta',
  inputSchema: {
    type: 'object',
    properties: {
      description: {
        type: 'string',
        description: 'Short label (3-6 words) shown in the transcript, e.g. "Find auth entrypoints".',
      },
      prompt: {
        type: 'string',
        description: 'Complete instructions: what to investigate or change, where to look, and what to report.',
      },
      kind: {
        type: 'string',
        enum: ['explore', 'general'],
        description: 'explore = read-only and parallel-safe; general = may edit files. Default general.',
      },
    },
    required: ['description', 'prompt'],
  },
  title: (input) => `Task(${input.kind ?? 'general'}) ${input.description ?? ''}`,
  async run(ctx, input): Promise<ToolResult> {
    const description = String(input.description ?? '').trim();
    const prompt = String(input.prompt ?? '').trim();
    if (!description || !prompt) {
      return { isError: true, output: 'Task needs a description and a prompt.', summary: 'missing input' };
    }
    if (!ctx.runSubagent) {
      return {
        isError: true,
        output: 'Subagents are not available in this session.',
        summary: 'unavailable',
      };
    }
    const kind = input.kind === 'explore' ? 'explore' : 'general';
    ctx.onProgress?.(`subagent: ${description}`);
    const started = Date.now();
    const result = await ctx.runSubagent({ description, prompt, kind });
    return {
      ...result,
      summary: result.summary ? `${result.summary} · ${Math.round((Date.now() - started) / 100) / 10}s` : result.summary,
    };
  },
};
