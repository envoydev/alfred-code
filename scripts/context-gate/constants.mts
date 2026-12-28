// The named values of the context gate (scripts/context-gate/).

/** The walk that asks again after an earlier guided walk, at any size. */
export const VALIDATE = 'validate';
export const WALKS = ['configure', VALIDATE] as const;
export const WALK_FLAG = '--walk';

// The shape of the session id Claude Code gives a shell command; a value of another shape reads as unset.
export const SESSION_ID_RE = /^[0-9a-f-]{36}$/;

// The reads: the usage row sits in a short tail (one retry over the wide one), a prior walk in the wide one.
export const USAGE_TAIL = 512 * 1024;
export const WIDE_TAIL = 8 * 1024 * 1024;

export const TRANSCRIPT_EXT = '.jsonl';

// The one output line, by answer.
export const LINE_UNREADABLE = 'context: unreadable - skip';
export const LINE_OFF = 'context: off - skip';
export const LINE_RAN_HERE = 'context: run here, as you chose this session - skip';
export const LINE_EARLIER_WALK = 'context: earlier guided walk - ask';
export const USAGE_HELP = 'usage: node scripts/context-gate.js --walk configure|validate';
