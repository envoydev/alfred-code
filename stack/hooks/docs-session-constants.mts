// docs-session-constants.mts - the named values of docs-session-command.mts and its parts: caps, windows, patterns and closed sets.
// A part of docs-session-command.mts: values only, no state and no call, so every part may import it.
export const ASK_SECTIONS = 3;
export const READ = 'node .claude/hooks/docs.js';
export const HOOK_BUDGET_MS = 6000;
export const SWEEP_MS = 7 * 24 * 3600 * 1000;
export const MAIN_ACTOR = 'main.session';
// The docs root a release before 2.0.0 read with no key: the installer moves a stranded one, the session start names what is left.
export const LEGACY_DOCS_ROOT = '.claude/docs';
// Finder / Explorer litter: a folder holding nothing else is an empty one. A working-tree source can hold it too (a release
// archive never does - it is untracked): the installer never copies it into a project and never hashes it.
export const OS_LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
export const UNKNOWN_SOURCE_WRITE = '<unknown source write>';
export const UNKNOWN_INTERPRETER_WRITE = '<unknown interpreter write>';
export const INLINE_FLAG = /^-(?:e|c|p|-eval|-print)$/;
// The spans of this session's own write-capable shell runs (recordRun): how many are kept, and what ends one. A run's
// span closes at its call's timeout (the harness default when none is given, its cap past that) plus the slack.
export const RUNS_KEPT = 50;
export const RUN_TIMEOUT_DEFAULT_MS = 120000;
export const RUN_TIMEOUT_MAX_MS = 600000;
export const RUN_SLACK_MS = 2000;
// A run that outlives its call: a PowerShell job, a command sent to the background with an `&`, nohup, setsid. An `&` that
// opens a statement is PowerShell's call operator (`& "C:\tools\gen.exe"`), which waits for its program.
export const BACKGROUND_COMMAND = /\bStart-Job\b|-AsJob\b|[^&<>|;\s{(=][ \t]*&(?![&>])|\b(?:nohup|setsid)\b/i;
// The system folders a read verb is run from by its full path (`/usr/bin/grep`): the folder is dropped before the read test.
export const SYSTEM_BIN = /^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?s?bin\//;
// Claude Code's own limits for a shell call: the default and the cap come from these variables when they are set.
export const RUN_TIMEOUT_ENV = { default: 'BASH_DEFAULT_TIMEOUT_MS', max: 'BASH_MAX_TIMEOUT_MS' } as const;
// The events whose run keeps a time budget.
export const BUDGETED_EVENTS = new Set(['SessionStart', 'PreToolUse', 'Stop', 'SubagentStart', 'SubagentStop']);
// The tool a seat hands its report back with.
// The agent that made a change is the only context that knows why it was made - the main session usually does not -
// so the ask lands with that agent, once, for the files THAT agent changed (its start snapshot against the tree now).
// WHEN it lands decides whether it counts: a seat reports through its SubagentHandback tool call, and the report is
// with the caller the moment that call returns. Asked at SubagentStop, all 48 asks of two weeks came after the hand-back
// and 41 of them were the transcript's last row - nothing acted on them (deep hooks review 2026-10-16). So the ask is a
// PreToolUse deny of the FIRST hand-back that owes one (the seat stays in its turn, answers, and sends the report again
// with the docs line), and SubagentStop asks only a seat that stopped without a hand-back. PreToolUse fires on that tool:
// 35 hook runs recorded in seat transcripts. Cursor has no such tool, so its seats keep the SubagentStop route. (The routes are
// `handback` and `subagentStop` in docs-session-seats.mts.)
export const HANDBACK_TOOL = 'SubagentHandback';
// The 2.x switch of each part, read where the prelude is not beside the hook.
export const LEGACY_PART = { block: 'DOCS_BLOCK', gate: 'DOCS_GATE', ask: 'DOCS_ASK' } as const;
// The Stop ask: how many files it names, how many Stops it waits out while background work runs, and its last lines.
export const FILES_NAMED = 4;
export const MAX_DEFERS = 3;
// At Stop the reply to the ask IS the session's last message - the one a print or SDK host reads, and the one a
// person scrolls back to - so it asks for the docs line and then the whole answer again (pilot 4: all 8 flow cells ended
// on 'docs ok'; a summary of three lines hid the answer the user had asked for). A seat's reply at SubagentStop is its
// report to the caller and keeps the shape it has.
export const SUMMARY_LAST = [
  'The user sees only your next message: the docs line first (docs ok, or the section you rewrote), then',
  'your whole last answer again, as the last text of this turn, with nothing cut from it.',
];
// An idle span of the session: the gap between two transcript rows that opens one, the edge a write inside it keeps, and
// the newest part of the transcript that is read for them.
export const IDLE_GAP_MS = 10 * 60 * 1000;
export const IDLE_EDGE_MS = 30 * 1000;
export const TRANSCRIPT_TAIL = 32 * 1024 * 1024;
// The docs-log.jsonl rows a reader looks for were appended seconds ago, by the agent just blocked, so the END of the file
// is where they are - and a ledger that has run for months is not read into memory to answer that.
export const LEDGER_TAIL = 256 * 1024;
// An answer that is the ask's own words and nothing else on its line: bare, quoted or bulleted.
export const DOCS_OK_LINE = /^[\s>*_`'"-]*docs ok[\s.!*_`'"]*$/i;
// The untracked-at-start record: the paths one record holds, and the git output it is read from.
export const UNTRACKED_CAP = 20000;
export const UNTRACKED_OUTPUT_MAX = 64 * 1024 * 1024;
// Claude Code's own seats that write no project code: the orientation block is ~1-4KB they never use and the snapshot
// feeds an ask they never earn (deep hooks review 2026-10-16). A stack seat or general-purpose still gets both. The built-in
// `web-fetch` seat needs no entry: Claude Code runs SubagentStart hooks for it from managed settings only
// (code.claude.com/docs/en/hooks, 'SubagentStart').
export const NO_DOCS_SEATS: ReadonlySet<string | undefined> = new Set(['Explore', 'Plan', 'claude-code-guide', 'statusline-setup']);
// A plan's line that names the doc sections its design read.
export const ORIENTED_LINE = /^[\s>*_-]*Oriented\**\s*:(.*)$/gim;
// A stamped plan: the lines its stamps are written on, and the stamp that closes it.
export const STAMP_LINE = /^\s*(?:[>*-]\s*)*\**\s*(?:Gated|Approved|Conformance|Completed|Status|Deviations|Result)\b/i;
export const COMPLETED_STAMP = /^\s*(?:[>*-]\s*)*\**\s*Completed\**\s*:/im;
// The seats of an architecture capture, the part of the transcript read for them, and how many held ones the state keeps.
export const ANALYZER_SEAT = /^(?:alfred-code:)?(?:architecture|code-quality|code-style|related-project|test-coverage)-analyzer$/;
export const SEAT_WINDOW = 8 * 1024 * 1024;
export const SEAT_HELD_CAP = 200;
// The map's files under awareness/, and a `docs.js set` ref naming one - never a bare `awareness/`, which would hold the
// run book's own sets.
export const MAP_FILE = /^(?:ARCHITECTURE-AWARENESS\.md|ARCHITECTURE-ORIENTATION-AWARENESS\.md|BRANCH-DELTA\.md|references\/|history\/)/;
export const MAP_REF = /^(?:awareness\/)?(?:ARCHITECTURE-AWARENESS#|ARCHITECTURE-ORIENTATION-AWARENESS#|references\/|history\/)/;
