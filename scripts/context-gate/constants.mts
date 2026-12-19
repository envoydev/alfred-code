// The named values of the context gate (scripts/context-gate/).

export const WALKS = ['configure', 'validate'] as const;
export const WALK_FLAG = '--walk';

// The session id Claude Code gives a shell command; a value that is not this shape reads as unset.
export const SESSION_ENV = 'CLAUDE_CODE_SESSION_ID';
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
