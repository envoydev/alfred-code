// The named values of the session surface map.
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const LOAD_POINTS = ['session-start', 'per-turn', 'per-tool', 'path-scoped', 'seat-dispatch', 'compaction', 'stop'];
export const LOAD_POINT_OF: Readonly<Record<string, string>> = {
    SessionStart: 'session-start', UserPromptSubmit: 'per-turn', UserPromptExpansion: 'per-turn', PreToolUse: 'per-tool',
    PostToolUse: 'per-tool', SubagentStart: 'seat-dispatch', PreCompact: 'compaction', Stop: 'stop', SubagentStop: 'stop',
};
export const DEFAULT_LOAD_POINT = 'per-tool';
export const UNIT_OF: Readonly<Record<string, string>> = { 'per-turn': ' a turn', 'seat-dispatch': ' the biggest dispatch', 'path-scoped': ' if every glob matches' };
export const SHOWN_WRITES = 20;

export const FLAG = {
    json: '--json', configDir: '--config-dir', window: '--window', listingFraction: '--listing-fraction', runHooks: '--run-hooks', withUser: '--with-user', model: '--model',
} as const;
export const VALUED_FLAGS: ReadonlySet<string | undefined> = new Set([FLAG.configDir, FLAG.window, FLAG.listingFraction, FLAG.model]);
export const USAGE = 'usage: session-surface.js <projectRoot> [--json] [--config-dir <dir>] [--window <n>] [--listing-fraction <f>] [--run-hooks] [--with-user] [--model <id>]';
export const DEFAULT_MODEL = 'claude-sonnet-5-5';

// The listing truncates each entry here unless settings say otherwise (skillListingMaxDescChars, the skills docs).
export const LISTING_MAX_DESC = 1536;
export const DEFAULT_WINDOW = 200000;
// The fraction is of the window in TOKENS and the harness counts the listing in chars, four to a token:
// measured '39 skills, 19901 chars > 8000 budget' at a 200K window and the 0.01 default (AGENTS.md, 2.1.284).
export const CHARS_PER_TOKEN = 4;
// Lint check 33's cap, read from its one home so the two never disagree.
export const CAP_FILE = path.join(ROOT, 'scripts', 'lint-skills.mts');
export const CAP_LINE = /const ALWAYS_ON_MAX = (\d+);/;

export const HOUSE = 'house';
export const USER = 'user';
export const PROJECT = 'project';
export const GENERATED = 'generated';
export const DENIED_AGENT = /^Agent\((.+)\)$/;
export const LOADER = 'rules-session.js';
export const OVERLAP_SHOWN = 90;

export const HOOK_TIMEOUT_CAP = 30;   // seconds - a probe never waits out the 600-second default of an untimed hook
export const HOOK_TIMEOUT_DEFAULT = 600;
export const BLOCK_STATUS = 2;
// Events whose matcher is silently ignored - they fire on every occurrence (code.claude.com/docs/en/hooks, the matcher
// table, read 2026-12-26).
export const NO_MATCHER: ReadonlySet<string> = new Set(['UserPromptSubmit', 'PostToolBatch', 'Stop', 'TeammateIdle', 'TaskCreated', 'TaskCompleted', 'WorktreeCreate', 'WorktreeRemove', 'MessageDisplay', 'CwdChanged']);
// FileChanged and StopFailure take a narrower exact set - letters, digits, `_` and `|`, split on `|` alone - so a `-`, a
// space or a `,` keeps their matcher a regex (hooks page, re-read 2026-12-26).
export const NARROW_MATCHER: ReadonlySet<string> = new Set(['FileChanged', 'StopFailure']);
export const NARROW_NAMES = /^[A-Za-z0-9_|]+$/;
export const NAMES = /^[A-Za-z0-9_\- ,|]+$/;
export const SCRIPT_NAME = /([^/\\"'\s]+\.(?:js|mjs|cjs|sh|ps1|py))/;
// A plain `node "<script>" [args]` line - every hook the stack ships.
export const NODE_LINE = /^node\s+("[^"]+"|\S+)((?:\s+(?:"[^"]*"|\S+))*)\s*$/;
export const SHELL_SIGNS = /[|&;<>$`]/;
export const NODE_WORDS = /"([^"]*)"|(\S+)/g;

export const SAMPLE_PROMPTS = ['fix the failing test in src/index.ts', 'what does this project do?'];
export const SAMPLE_TOOLS = ['Bash', 'PowerShell', 'Monitor', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Grep', 'Glob',
    'Agent', 'Task', 'Skill', 'AskUserQuestion', 'WebFetch', 'WebSearch', 'ToolSearch', 'LSP'];
export const SAMPLE_SOURCES: Readonly<Record<string, string[]>> = { SessionStart: ['startup', 'resume', 'clear', 'compact', 'fork'], PreCompact: ['manual', 'auto'] };
export const TOOL_EVENT = /^(Pre|Post)ToolUse/;
export const INJECTING_EVENT = /^(PostToolUse|UserPromptExpansion)$/;
export const STOP_EVENT = /Stop$/;

export const SNAPSHOT_DEPTH = 8;
export const PROJECT_SKIP = ['.git'];
// The account dir's caches and transcripts, which a snapshot leaves out.
export const ACCOUNT_SKIP = ['projects', path.join('plugins', 'cache'), path.join('plugins', 'marketplaces'), 'backups', 'statsig', 'todos', 'shell-snapshots'];
export const DOCS_ROOTS = ['.alfred', '.claude'];

export const GENERATED_RULE = /\.claude\/rules\/([a-z0-9-]+)\.md/g;
// The memory files a session loads at launch (code.claude.com/docs/en/memory, read 2026-12-26): CLAUDE.md,
// .claude/CLAUDE.md and CLAUDE.local.md in the project and every directory above it, root first; AGENTS.md and
// .claude/AGENTS.md in their place only while none of those three sits anywhere on that path. `@path` imports
// expand, four hops deep, skipping code spans and fenced blocks. The user's own ~/.claude/CLAUDE.md is --with-user's.
export const CLAUDE_FILES = ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'];
export const AGENTS_FILES = ['AGENTS.md', path.join('.claude', 'AGENTS.md')];
export const IMPORT_HOPS = 4;
export const SESSIONS_DIR = path.join('.alfred', 'state', 'sessions');
export const MARKER_FILE = /^rules-.+-m-[\da-f]{12}-[1-5]$/;
export const UNSENT_LINE = '/ not sent: ';
export const MAIN_ACTOR = 'main';
