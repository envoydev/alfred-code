// mode-queue-constants.mts - what the mode writer (mode-apply.mts and its parts) reads of a prompt's waiting row, of a text
// nobody typed, and of the keys and levels it writes.

// How far back a prompt's own waiting row is looked for.
export const STANDING_TAIL_BYTES = 8 << 20;
// The calls whose input becomes a message of a later turn, and the file that keeps the scheduled ones.
export const SCHEDULE_TOOLS: ReadonlySet<string> = new Set(['CronCreate', 'ScheduleWakeup', 'RemoteTrigger', 'SendMessage']);
export const SCHEDULED_FILE = ['.claude', 'scheduled_tasks.json'] as const;
export const COMMAND_FORM_RE = /^\s*(?:\/|<command-(?:message|name)>)/;
export const SCHEDULED_LINE = 'was not switched: this text stands in a scheduled task or an agent\'s message of this session - type it yourself in other words, or as the command after Esc';
export const BUSY_LINE = 'was not switched: another switch of this session holds the lock - type it again';
export const SCORING_KEYS: readonly string[] = ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS', 'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR'];
// The queue reader: how far back it starts with no stored byte, how much one call reads, the growth worth storing with no
// switch found, and the removals that deliver a queued text rather than take it back.
export const QUEUE_BACK_BYTES = 256 << 10;
export const QUEUE_READ_MAX_BYTES = 8 << 20;
export const QUEUE_STORE_BYTES = 64 << 10;
export const QUEUE_DELIVERED: ReadonlySet<string> = new Set(['absorbed_mid_turn', 'delivered_to_agent']);
// How far past now a recorded time may lie and still be one.
export const AHEAD_MS = 60_000;
// A guard level that goes up closes, one that goes down opens.
export const LEVEL_RANK: Readonly<Record<string, number>> = { low: 0, medium: 1, high: 2 };
// How long before a writer took the lock a closing word of another mode may have been typed and still be written over by it.
export const CLOSED_BESIDE_MS = 10_000;
