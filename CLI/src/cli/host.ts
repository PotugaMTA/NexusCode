/** What slash commands are allowed to touch on the running app. */
import type { Config, PermissionMode } from '../core/config.ts';
import type { SessionData } from '../core/sessions.ts';
import type { TerminalUI } from './ui.ts';
import type { TodoItem } from '../tools/types.ts';

export interface CommandHost {
  ui: TerminalUI;
  config: Config;
  session: SessionData;
  providerId: string;
  model: string;
  cwd: string;
  home: string;
  mode: PermissionMode;
  demo: boolean;
  todos: TodoItem[];
  mcpTools(): Array<{ server: string; name: string; description: string }>;
  saveConfig(): void;
  setModel(model: string, provider?: string): Promise<void>;
  setMode(mode: PermissionMode): void;
  setTheme(name: string): void;
  compact(): Promise<void>;
  resetSession(): void;
  resume(id: string): Promise<boolean>;
  runDoctor(): Promise<void>;
  login(provider?: string): Promise<boolean>;
  logout(provider?: string): void;
  exportTranscript(path?: string): string;
  undo(): void;
  quit(): void;
}
