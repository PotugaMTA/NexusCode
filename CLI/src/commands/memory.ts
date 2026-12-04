/** `/memory`: inspect the instruction files loaded into the prompt, or add a note. */
import { createPainter, theme } from '../ui/theme.ts';
import { padEnd } from '../ui/layout.ts';
import { paths } from '../core/paths.ts';
import { appendMemoryNote, memoryEntries, projectMemoryPath } from '../core/memory.ts';
import { displayPath } from '../core/fsutil.ts';
import type { SlashCommand } from './index.ts';

const P = createPainter();
const c = () => theme().colors;

function describeSize(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${bytes} B`;
}

export const memoryCommand: SlashCommand = {
  name: 'memory',
  usage: '[add|path]',
  summary: 'Show the instruction files, or add a note',
  source: 'builtin',
  run: (host, args) => {
    const action = args[0];
    if (action === 'add') {
      const note = args.slice(1).join(' ').trim();
      if (!note) {
        host.ui.error('Usage: /memory add <text>');
        return 'continue';
      }
      try {
        const file = appendMemoryNote(host.cwd, note);
        host.ui.success(`Added to ${P.fg(c().muted)(displayPath(host.cwd, file))} — applied from your next message.`);
      } catch (error) {
        host.ui.error((error as Error).message);
      }
      return 'continue';
    }
    if (action === 'path') {
      host.ui.info(projectMemoryPath(host.cwd));
      host.ui.hint(`User-level: ${paths.memory()}`);
      return 'continue';
    }

    const entries = memoryEntries(host.cwd);
    host.ui.blank();
    if (!entries.length) {
      host.ui.hint('No instruction files yet. Create one with /init or /memory add <text>.');
      host.ui.hint(`User-level memory: ${paths.memory()}`);
      host.ui.blank();
      return 'continue';
    }
    for (const entry of entries) {
      const scope = P.fg(c().accent)(padEnd(entry.global ? 'user' : 'project', 8));
      const path = P.fg(c().text)(displayPath(host.cwd, entry.path));
      const meta = P.fg(c().dim)(`· ${entry.lines} lines · ${describeSize(entry.bytes)}`);
      host.ui.line(`  ${scope}${path} ${meta}`);
    }
    host.ui.blank();
    host.ui.hint('Add a note with /memory add <text>, or start a message with #.');
    host.ui.blank();
    return 'continue';
  },
};
