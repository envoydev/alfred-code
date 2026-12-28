// mode-queue-constants.mts - what mode-apply.mts reads of a prompt's waiting row and of a text nobody typed.

// How far back a prompt's own waiting row is looked for.
export const STANDING_TAIL_BYTES = 8 << 20;
// The calls whose input becomes a message of a later turn, and the file that keeps the scheduled ones.
export const SCHEDULE_TOOLS: ReadonlySet<string> = new Set(['CronCreate', 'ScheduleWakeup', 'RemoteTrigger', 'SendMessage']);
export const SCHEDULED_FILE = ['.claude', 'scheduled_tasks.json'] as const;
export const COMMAND_FORM_RE = /^\s*(?:\/|<command-(?:message|name)>)/;
export const SCHEDULED_LINE = 'was not switched: this text stands in a scheduled task or an agent\'s message of this session - type it yourself in other words, or as the command after Esc';
export const BUSY_LINE = 'was not switched: another switch of this session holds the lock - type it again';
