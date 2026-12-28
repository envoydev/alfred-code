// fresh-session-constants.mts - the named values of fresh-session.mts and its parts.

// ---- the trigger and the windows ----------------------------------------------------------------------------------
// The default's seed, and what it reads as when unset or garbage: it fires before compaction in every window of 200K or
// more, so a session the hook cannot place is never judged against a number past where the harness compacts.
export const DEFAULT_SEED = 180000;
// A trigger at or above what it is judged against sits at this share of it: one that cannot be reached is no gate.
export const WINDOW_SHARE = 0.9;
// What Claude Code takes as an auto-compact window (code.claude.com/docs/en/model-config, 'Values and warnings').
export const COMPACT_WINDOW_MIN = 100000;
export const COMPACT_WINDOW_MAX = 1000000;
// How many sessions' models are kept.
export const SAVED_MODELS = 40;
// The /clear command row a session a /clear started opens on.
export const CLEAR_START_RE = /<command-name>\/clear<\/command-name>/;

// ---- the recorded compact points ------------------------------------------------------------------------------------
export const COMPACT_POINTS_DAYS = 30;
export const COMPACT_FRESH_MS = 5 * 60 * 1000;   // a compact start reads the boundary of ITS compaction: an older last boundary is an earlier one (12c)
export const COMPACT_POINTS_MAX = 40;
// Under this many tokens a compaction is no measure of where the harness compacts.
export const COMPACT_POINT_TOKENS_MIN = 50000;
// How far past the configured window a recorded compaction must sit before that window counts as not honoured.
export const IGNORED_SLACK = 1.05;

// ---- the settle pass ------------------------------------------------------------------------------------------------
export const SETTLE_BUDGET = 64 * 1024 * 1024;
export const READ_CAP = 32 * 1024 * 1024;
export const READ_SLACK = 1200000;
export const DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
// How long after a point its transcript is left alone, and how far from a boundary its idle notice may stand.
export const NOTICE_MS = 30000;
// How far a boundary may stand from the point, and how long after it the boundary is still looked for.
export const BOUNDARY_SLACK_MS = 120000;
export const BOUNDARY_WAIT_MS = 750000;
// When a point nobody can tie is dropped: its transcript is missing or went on without a boundary, or nothing decided it.
export const UNTIED_MS = 600000;
export const UNDECIDED_MS = 3600000;
// Points closer than this are read in one window.
export const RUN_GAP_MS = 900000;
export const COMPACTION_TAIL = 4 * 1024 * 1024;
export const COMMAND_ROW_RE = /^\s*<command-(?:name|message)>/;
export const LOCAL_OUTPUT_RE = /^\s*<local-command-std(?:out|err)>/;

// ---- the verdict ----------------------------------------------------------------------------------------------------
export const PAYBACK_DEFAULT = 30;
export const FLOOR_CHUNK = 512 * 1024;
export const FLOOR_READ_MAX = 8 * 1024 * 1024;
export const RESUME_READ = 13000;
export const CACHE_READ_RATES: Readonly<Record<string, number>> = Object.freeze({ 'claude-opus-5-6': 50, 'claude-sonnet-5-6': 50, 'claude-opus-5-5': 50, 'claude-sonnet-5-5': 50,
    'claude-fable-5-2': 25, 'claude-mythos-5-2': 25,
    'claude-fable-5-1': 25, 'claude-mythos-5-1': 25 });
export const OTHER_READ_RATE = 100;   // an unknown model over-states the read: more offers, the old direction
export const WRITE_RATES = Object.freeze({ '1h': 2000, '5m': 1250 });
export const AFTER_HOURS_FOLLOW = 'cache';   // the catalog's default word (meta/environment.json): anything not an hour count follows
export const HOUR_MS = 3600000;
export const CACHE_LIFE_MS = Object.freeze({ '1h': HOUR_MS, '5m': 300000 });
export const IDLE_WAIT_FALLBACK_MS = HOUR_MS;

// ---- runs and asks --------------------------------------------------------------------------------------------------
// A RUN is what the user typed: the slash route's `<command-name>` marker in a HUMAN turn's own prompt.
export const RUN_MARKER_RE = /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/;
// ...and an answer is not a RUN until it WORKED: audit 2026-10-20 C13 - the model gate's one-line refusal
// ('switch to Sonnet and run it again'), after a single probe call, read as a finished run and the re-typed command was
// told to start a fresh session. A run counts once its answer made RUN_MIN_CALLS tool calls, the whole run's calls
// counted across the human turns inside it; an ask is a call, so a run that stopped to ask and went on still counts.
export const RUN_MIN_CALLS = 2;
export const FRESH_ASK_RE = /(?:fresh session|new session|fresh chat)/i;
// Both answer wordings: a picked option, and a free-text one ('The user answered:' - 7 of 12 answers in audit
// 2026-10-10 session 5e550041, whose 4-second acknowledgement the Stop branch then blocked).
export const ANSWERED_RE = /^\s*(?:Your questions have been answered:|The user answered:)/;
export const ANSWERED_OR_DECLINED_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/i;
// How far the carry must grow before an offer is made again - 150k -> 225k -> 337k: an escalation that tracks the cost
// growing rather than the ask count (guard-stop-contract-state.mts lastBlockCtx).
export const REOFFER_GROWTH = 1.5;

// ---- how much of a transcript's end is read, and how much where that held no answer ---------------------------------
export const TAIL = 512 * 1024;
export const TAIL_WIDE = 8 * 1024 * 1024;
export const TAIL_SMALL = 64 * 1024;
export const TAIL_SMALL_WIDE = 1024 * 1024;
export const HEAD = 64 * 1024;
