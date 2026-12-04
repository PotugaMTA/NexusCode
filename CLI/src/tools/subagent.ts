/** Task: hand a scoped job to a subagent with its own context. */
import type { Tool, ToolResult } from './types.ts';

export interface TaskInput extends Record<string, unknown> {
  description: string;
  prompt: string;
  kind?: 'explore' | 'general';
  subagent_type?: string;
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
      subagent_type: {
        type: 'string',
        description:
          'Optional name of a specialised agent defined in .nexuscode/agents or ~/.nexuscode/agents. ' +
          'It brings its own instructions, tool allow-list and model. Omit to use the built-in explore/general agent.',
      },
    },
    required: ['description', 'prompt'],
  },
  title: (input) => `Task(${input.subagent_type || input.kind || 'general'}) ${input.description ?? ''}`,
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
    const agent = typeof input.subagent_type === 'string' ? input.subagent_type.trim() : '';
    ctx.onProgress?.(`subagent: ${agent || description}`);
    const started = Date.now();
    const result = await ctx.runSubagent({ description, prompt, kind, ...(agent ? { agent } : {}) });
    return {
      ...result,
      summary: result.summary ? `${result.summary} · ${Math.round((Date.now() - started) / 100) / 10}s` : result.summary,
    };
  },
};
