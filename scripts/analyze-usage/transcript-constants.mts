// the named values of the transcript parser: the markers it reads a row by, its limits and its tool sets.

export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
export const ASSISTANT_ROW_RE = /"type"\s*:\s*"assistant"/;
export const SYNTHETIC_MODEL = '<synthetic>';
// How the server part of an MCP tool's name opens when a plugin brought the server.
export const PLUGIN_SERVER_PREFIX = 'plugin_';
// The folder of a session's seat transcripts, and how many folders below it are read.
export const SEATS_FOLDER = 'subagents';
export const SEAT_WALK_DEPTH = 2;

export const INTERRUPT_MARKER = '[Request interrupted by user';
export const COMMAND_NAME_G = /<command-name>\s*\/?\s*([A-Za-z0-9_:-]+)\s*<\/command-name>/g;
// The line a skill's body opens with, and the folder it names.
export const SKILL_BODY_RE = /^Base directory for this skill:/;
export const SKILL_FOLDER_RE = /^Base directory for this skill:\s*(.*)/;
// The bracket the harness prints on a hook's denial, `[node "<path>/hooks/<file>.js"]`, with either separator.
export const DENIAL_HOOK_RE = /\[[^\]]*[/\\]hooks[/\\]([A-Za-z0-9._-]+\.js)/;
// The tags a row the harness wrote opens with, for a transcript whose rows carry no origin.
export const INJECTED_TEXT_RE = /^\s*<(task-notification|system-reminder|teammate-message|background-task|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|fork-boilerplate)\b/;
// A human turn that says only 'keep going', at most this long, opens no new phase.
export const CONTINUATION_RE = /^(?:y|yes|yep|yeah|ok|okay|k|sure|go|go on|go ahead|continue|proceed|next|do it|carry on|again)\b[\s.!,]*$/i;
export const CONTINUATION_MAX_CHARS = 60;
// How far the notice of an idle compaction may sit from the compaction's own row.
export const IDLE_NOTICE_MS = 30000;

// Claude Code's own miss rule: a request that re-processed more than this share, and at least this many tokens, of what
// the request before it had cached.
export const CACHE_MISS_SHARE = 0.05;
export const CACHE_MISS_MIN_TOKENS = 2000;
export const CACHE_MISSES_KEPT = 10;
// A cache write this large on a context that shrank is a re-cached prompt.
export const RECACHE_MIN_TOKENS = 20000;
export const SPIKES_KEPT = 5;
export const TOP_RESULTS_KEPT = 12;
// An isMeta text after a Skill call is the skill's body from this size on.
export const SKILL_BODY_MIN_CHARS = 500;
// A skill called within this many messages of another skill's call was loaded for that one.
export const COMPANION_MAX_MSGS = 5;
// A first prompt under this many tokens is not named beside the floor.
export const FLOOR_PROMPT_MIN_TOKENS = 1000;
export const SPIKE_CAUSES_SHOWN = 3;

export const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
export const DISPATCH_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
// How much of a call's own words its label keeps: a sentence, or a name.
export const LABEL_TEXT_CHARS = 70;
export const LABEL_NAME_CHARS = 120;
// At the start of a segment of the quote-masked command; a newline opens one as `;` does.
export const GIT_COMMIT_G = /(?:^|[;&|(\n]\s*)git\s+(?:-[\w-]+(?:[= ]\S+)?\s+)*commit\b/g;
export const PR_MERGE_G = /(?:^|[;&|(\n]\s*)gh\s+pr\s+merge\b/g;
export const PLAN_COMPLETE_CALL_RE = /plan-status\.js["']?\s+complete\b/;
export const PLAN_COMPLETE_OK_RE = /(?:^|\n)plan-status: complete ok - plan /;
