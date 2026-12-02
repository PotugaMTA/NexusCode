/** TodoWrite: the model's visible plan. */
import type { TodoItem, Tool, ToolResult } from './types.ts';

const STATUSES = new Set(['pending', 'in_progress', 'completed']);

export const todoWriteTool: Tool<{ todos: TodoItem[] }> = {
  name: 'TodoWrite',
  description:
    'Maintain the task list for the current session. Use it for work with three or more steps. Keep exactly one ' +
    'item in_progress at a time and mark items completed immediately after finishing them.',
  category: 'meta',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        description: 'The complete todo list. Replaces the previous list.',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'What needs to be done, in imperative form.' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            activeForm: { type: 'string', description: 'Present-continuous form shown while running.' },
          },
          required: ['content', 'status'],
        },
      },
    },
    required: ['todos'],
  },
  title: (input) => `Update plan (${input.todos?.length ?? 0} items)`,
  async run(ctx, input): Promise<ToolResult> {
    const raw = Array.isArray(input.todos) ? input.todos : [];
    const items: TodoItem[] = raw
      .filter((item) => item && typeof item.content === 'string' && item.content.trim() !== '')
      .map((item) => ({
        content: String(item.content).slice(0, 300),
        status: STATUSES.has(item.status) ? item.status : 'pending',
        ...(item.activeForm ? { activeForm: String(item.activeForm).slice(0, 300) } : {}),
      }));
    if (!items.length) {
      return { isError: true, output: 'The todo list cannot be empty.', summary: 'empty list' };
    }
    ctx.setTodos(items);
    const done = items.filter((i) => i.status === 'completed').length;
    const open = items.find((i) => i.status === 'in_progress') ?? items.find((i) => i.status === 'pending');
    return {
      output: `Plan updated (${done}/${items.length} complete).${open ? `\nNext: ${open.content}` : ''}`,
      summary: `${done}/${items.length} done`,
      display: { kind: 'todo', items },
    };
  },
};

export function renderTodoLines(items: TodoItem[]): string[] {
  return items.map((item) => {
    const mark = item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '◐' : '○';
    return `${mark} ${item.content}`;
  });
}
