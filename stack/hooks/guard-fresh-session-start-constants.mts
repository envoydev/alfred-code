// guard-fresh-session-start-constants.mts - every named value of guard-fresh-session-start-command.mts and its parts: the bounds of
// their reads, the patterns, and the fixed texts. The orchestration roster stays in the command file, where lint check 29 reads it, and
// the permissions line's texts stay in their own file, which an install may lack.

// How much of the transcript each reader takes from its end.
export const USAGE_TAIL_BYTES = 512 * 1024;
export const WIDE_TAIL_BYTES = 8 * 1024 * 1024;   // measured over the audited corpus: p90 transcript 0.7MB, largest 10.6MB
export const ASK_TAIL_BYTES = 256 * 1024;
export const REPLY_TAIL_BYTES = 1024 * 1024;
export const PLAN_TAIL_BYTES = 2 * 1024 * 1024;
export const BOUNDARY_TAIL_BYTES = 4 * 1024 * 1024;
export const CHUNK_BYTES = 4 * 1024 * 1024;   // one read of a whole-transcript walk

// The re-offer step where the engine exports none (an older fresh-session.mts, or the stand-in for a missing one).
export const REOFFER_GROWTH_FALLBACK = 1.5;
// With no prompt id a line typed again cannot be told from one expansion repeated, so the first expansion counts for this long.
export const SAID_FALLBACK_MS = 10000;
export const HOLD_STALE_MS = 12 * 3600 * 1000;
export const HOLD_DENIALS_MAX = 2;
export const POINTER_MAX_AGE_MS = 60 * 60 * 1000;
export const PLAN_BYTES_MAX = 2 * 1024 * 1024;
export const FRONTMATTER_BYTES = 4096;
export const FILES_SHOWN = 50;
// The open flows a snapshot names, the newest last.
export const FLOW_CHAIN = 3;
// A Skill body past about 5,000 tokens comes back cut after a compaction, and one with this many Skill calls after it can fall out of
// the 25,000-token budget (code.claude.com/docs/en/skills).
export const REATTACH_CHARS = 18000;
export const REATTACH_LATER = 5;

export const SHELL_TOOL_RE = /^(?:Bash|PowerShell|Monitor)$/;
export const FILE_TOOL_RE = /^(?:Write|Edit|MultiEdit)$/;
export const SEAT_TOOL_RE = /^(?:Agent|Task)$/;
export const HOLD_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Monitor|Agent|Task|Skill)$/;
export const AUTO_SELF_RE = /^(?:alfred-code:)?(?:alfred-)?mode-auto-run$/;
// Every family that can run in auto-run, and so every one whose first reply opens with the mode banner.
export const AUTO_SKILL_RE = /^(?:alfred-code:)?(?:alfred-)?(?:task|capture|loop|issue|mode)-[a-z][a-z0-9-]*$/;   // hook-prelude.mts FLOW_FAMILY_RE
// The one plain word typed after a mode command, as typed: 'om' in `auto-run om`, in the tagged form's args too. A line
// with a second token, a digit or a flag after the command has none, and keeps the 'type the command alone' line.
export const MODE_TYPO_RE = /^[A-Za-z]{1,20}$/;
export const PLAN_FILE_RE = /(?:^|[\\/])plans[\\/][^\\/]+\.md$/i;
export const DONE_LINE_RE = /^\s*[-*]\s*\**status\**\s*:\s*\**\s*`?DONE\b/im;
export const STATUS_RE = /^\s*[-*]\s*\**status\**\s*:\s*\**\s*`?([A-Za-z_]+)/im;
export const SHORT_STEP_RE = /\b(?:single|one) short step\b/i;
// AC-6 (session 5e550017: held after 9.8h idle for a task of ~3 messages under a quoted payback of ~26): the second exit,
// work shorter than the payback the hold quoted. Its count must be under the payback the hold recorded at its denial; said
// before any denial, the line form is taken as the single-short-step line is.
export const FEWER_RE = /\bfewer messages than the payback\b[^\n]*?~\s*(\d+)\s*messages?\b/i;
export const NO_FILE_RE = /^(?:\/dev\/(?:null|stdout|stderr|tty)|\$null)$/i;   // the null device, PowerShell's own spelling of it, and the terminal

export const UNATTENDED_SKIP = 'skip: auto-run is on, or this is a print-mode run - no person is asked, logged, not offered';
export const HOLD_EXIT = `If the remaining work is a single short step, or fewer messages than the payback, say so in one line -\n`
  + `'single short step: <what>' or 'fewer messages than the payback: <what>, ~N messages' - and retry this call.`;
// The idle compaction's line (fresh-session.mts idleCompaction): no full context caused it, so nothing is offered. Claude
// Code compacts an idle conversation only while it is on the one-hour cache (code.claude.com/docs/en/prompt-caching,
// 'Compacting the conversation'), so this line and the idle-gap offer's one-hour wait (U16) meet the same gap: the
// compaction comes first, and the offer reads no context past it.
export const IDLE_NOTE = "This session was compacted while idle - Claude Code's idle compaction, which runs on the one-hour prompt cache "
  + 'about an hour after the last reply, before that cache expired - not because the context filled up, so no fresh session is offered. '
  + 'Continue the work from the summary.';
export const BANNER_HEAD = 'Open your reply to this command with these two lines, exactly as written, and never repeat them in a later reply:';
// A mode command's `[mode]` line after its save to the mode file (mode commands v2, spec 3.3), which the command file
// tells the model to say. A mode stays on for the checkout, new sessions included, until its off.
export const AUTO_ON = '[mode] auto-run is ON until /alfred-code:mode:auto-run off, new sessions included: each ask takes its (Recommended) option, and an act that waits for you is parked and listed at the close.'
  + ' auto-compact is ON with it';
// The scoring command's own grammar (R7): said when `on` or `off` is followed by something that is no level or end.
export const SCORING_GRAMMAR = '[mode] scoring takes on or off, then a level from 60 to 100, then level [stall], stall <n>, rounds <n> or <n>, then floor last after on - nothing changed';
// Claude Code's bundled reviews, each with the stack's own.
export const BUILTIN_REVIEW = { 'code-review': '/review-code', 'security-review': '/review-security' } as const;
