/** `/rewind`: return the conversation to the state before an earlier turn. */
import { createPainter, theme } from '../ui/theme.ts';
import { timeAgo, truncate } from '../ui/layout.ts';
import type { SlashCommand } from './index.ts';

const P = createPainter();
const c = () => theme().colors;

export const rewindCommand: SlashCommand = {
  name: 'rewind',
  aliases: ['checkpoints'],
  usage: '[n]',
  summary: 'Return the conversation to an earlier turn',
  source: 'builtin',
  run: (host, args) => {
    const points = host.checkpoints();
    if (!points.length) {
      host.ui.error('Nothing to rewind: this session has no saved turns yet.');
      return 'continue';
    }

    if (!args[0]) {
      host.ui.blank();
      host.ui.hint('Rewind to the state before a turn: that prompt and everything after it are removed.');
      points.forEach((point, index) => {
        const position = P.fg(c().accent)(String(index + 1).padStart(2, ' '));
        const label = P.fg(c().text)(truncate(point.label, Math.max(20, host.ui.columns - 34)));
        const meta = P.fg(c().dim)(`· turn ${point.turn} · ${timeAgo(point.at)}`);
        host.ui.line(`  ${position}  ${label} ${meta}`);
      });
      host.ui.blank();
      host.ui.hint('Use /rewind <n>. File edits stay on disk — /undo reverts those.');
      return 'continue';
    }

    const position = Number(args[0]);
    if (!/^\d+$/.test(args[0]!.trim())) {
      host.ui.error(`"${args[0]}" is not a turn number. Use /rewind to list them.`);
      return 'continue';
    }
    const result = host.rewindTo(position);
    if (!result.ok) {
      host.ui.error(result.message);
      return 'continue';
    }
    host.ui.success(result.message);
    return 'continue';
  },
};
