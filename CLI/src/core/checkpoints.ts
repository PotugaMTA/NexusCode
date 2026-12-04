/**
 * Conversation checkpoints for `/rewind`.
 *
 * A checkpoint records the message index *before* a user turn. Rewinding means
 * truncating the transcript back to that index, so nothing that arrived later
 * can survive. File edits are not touched — `/undo` handles those.
 */
export interface Checkpoint {
  /** 1-based turn number shown to the user. */
  turn: number;
  /** `messages.length` at the moment the turn started. */
  index: number;
  /** First line of the prompt, for the picker. */
  label: string;
  at: number;
}

export const MAX_CHECKPOINTS = 50;

export function addCheckpoint(list: Checkpoint[], checkpoint: Checkpoint): Checkpoint[] {
  const kept = list.filter((item) => item.index < checkpoint.index);
  kept.push(checkpoint);
  return kept.slice(-MAX_CHECKPOINTS);
}

export type RewindPlan =
  | { ok: true; checkpoint: Checkpoint; removed: number; position: number }
  | { ok: false; reason: string };

/**
 * Decide what `/rewind <position>` would do. `position` is 1-based into `list`.
 * Refuses instead of guessing: no points, out of range, or nothing to remove.
 */
export function planRewind(list: Checkpoint[], messageCount: number, position: number): RewindPlan {
  if (!list.length) return { ok: false, reason: 'Nothing to rewind: this session has no saved turns yet.' };
  if (!Number.isInteger(position) || position < 1 || position > list.length) {
    return { ok: false, reason: `Pick a turn between 1 and ${list.length}.` };
  }
  const checkpoint = list[position - 1]!;
  if (!Number.isInteger(checkpoint.index) || checkpoint.index < 0) {
    return { ok: false, reason: 'That checkpoint is not valid; nothing was changed.' };
  }
  if (checkpoint.index >= messageCount) {
    return { ok: false, reason: 'The conversation is already at (or before) that point; nothing to restore.' };
  }
  return { ok: true, checkpoint, removed: messageCount - checkpoint.index, position };
}

/** Trim history to just before the rewound turn. */
export function truncateAt<T>(messages: T[], checkpoint: Checkpoint): T[] {
  return messages.slice(0, checkpoint.index);
}

/** Checkpoints that still make sense after a rewind. */
export function checkpointsBefore(list: Checkpoint[], checkpoint: Checkpoint): Checkpoint[] {
  return list.filter((item) => item.index < checkpoint.index);
}
