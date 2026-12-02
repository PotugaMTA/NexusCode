/** Tool registry. MCP tools are added at runtime through registerTools(). */
import type { ToolSchema } from '../llm/types.ts';
import { bashTool } from './bash.ts';
import { editTool, multiEditTool, readTool, writeTool } from './files.ts';
import { globTool, grepTool, lsTool } from './search.ts';
import { taskTool } from './subagent.ts';
import { todoWriteTool } from './todo.ts';
import { webFetchTool } from './web.ts';
import type { Tool } from './types.ts';

const BASE_TOOLS: Tool<any>[] = [
  readTool,
  writeTool,
  editTool,
  multiEditTool,
  bashTool,
  globTool,
  grepTool,
  lsTool,
  webFetchTool,
  todoWriteTool,
  taskTool,
];

const registry = new Map<string, Tool<any>>(BASE_TOOLS.map((tool) => [tool.name, tool]));

export function allTools(): Tool<any>[] {
  return [...registry.values()];
}

export function getTool(name: string): Tool<any> | undefined {
  return registry.get(name);
}

export function registerTools(tools: Tool<any>[]): void {
  for (const tool of tools) registry.set(tool.name, tool);
}

export function toolSchemas(): ToolSchema[] {
  return [...registry.values()].map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema as ToolSchema['input_schema'],
  }));
}

/** What a permission dialog should show for this tool call. */
export function permissionSubject(tool: Tool<any>, input: Record<string, unknown>, displayPath: (p: string) => string): string {
  switch (tool.name) {
    case 'Bash':
      return String(input.command ?? '');
    case 'WebFetch':
      return String(input.url ?? '');
    case 'Glob':
      return `${input.pattern ?? ''}${input.path ? ` in ${input.path}` : ''}`;
    case 'Grep':
      return `${input.pattern ?? ''}${input.path ? ` in ${input.path}` : ''}`;
    case 'TodoWrite':
      return `${Array.isArray(input.todos) ? input.todos.length : 0} items`;
    default: {
      const file = input.file_path;
      return typeof file === 'string' ? displayPath(file) : '';
    }
  }
}

/** Subjects are paths relative to cwd; keep rules readable. */
export function ruleSubject(tool: Tool<any>, input: Record<string, unknown>, relative: (p: string) => string): string {
  if (tool.name === 'Bash') return String(input.command ?? '');
  if (tool.name === 'WebFetch') return String(input.url ?? '');
  if (typeof input.file_path === 'string') return relative(input.file_path);
  if (typeof input.path === 'string') return relative(input.path);
  return '';
}

export { BASE_TOOLS };
