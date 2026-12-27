import type { DocDef } from './preferences-session-types.mts';

export const HOOK = 'preferences-session';
// The hook's parts a person can switch off, each as `preferences-session:<part>` in the off-list.
export const PART = Object.freeze({ host: 'host', tools: 'tools' });
export const EVENT = Object.freeze({ start: 'SessionStart', seat: 'SubagentStart', typed: 'UserPromptExpansion', call: 'PreToolUse' });
export const SOURCE = Object.freeze({ clear: 'clear', compact: 'compact' });
export const NO_RECORD = 'preferences-session could not keep its read record, so it holds nothing';

// ---- the docs -----------------------------------------------------------------------------------------------------
export const PREFS = 'preferences';
// The hand-over order is the priority order: the user's own two docs first, the captured project doc after them.
export const CODE_DOCS: DocDef[] = [
  { key: 'PERSONAL-CODE', file: 'PERSONAL-CODE-PREFERENCES.md', entries: true },
  { key: 'ARCHITECTURE', file: 'ARCHITECTURE-PREFERENCES.md', entries: true },
  { key: 'PROJECT-CODE', file: 'PROJECT-CODE-PREFERENCES.md', sectioned: true },
];
export const GIT_DOC: DocDef = { key: 'GIT', file: 'GIT-PREFERENCES.md' };
export const PERSONAL_DOC: DocDef = { key: 'PERSONAL', file: 'PERSONAL-PREFERENCES.md' };
export const TOOLS_DOC: DocDef = { key: 'TOOLS', file: 'TOOLS-PREFERENCES.md' };
export const ALL_DOCS = [...CODE_DOCS, GIT_DOC];
export const DOC_READ_BYTES = 512 * 1024;
export const CHECK_LINE = /^- Check:/;
export const SCOPE_LINE = /^- Scope:/;
// The title and the stamp lines above a doc's entries: they say nothing a model follows.
export const TITLE_OR_STAMP = /^#\s|^(?:Updated|Retired|Captured):/;
// The locked keys the seed carries, for an install whose seed is not beside this hook.
export const KNOWN_LOCKED = /^(?:consent|checkpoint|safety|attribution|checks)$/;

// ---- the rooms of a hand-over -------------------------------------------------------------------------------------
// preferences.js caps the doc at 3,000 chars; the push cuts a hand-edited one a little past that, at a line or a word.
export const PUSH_CAP = 3200;
// The pasted text's budget, ONE room for both holds of a call (git first); the frame lines around it stay under 1,000
// more, so a denial stays under Claude Code's 10,000-char hook output cap. preferences.js caps the git doc at 5,000, so
// it fits whole and leaves the code docs room beside it; the user's code and architecture docs have no doc cap (the
// user's ruling of 2026-10-22) - what does not fit one room comes with the retry, one entry at most 5,000.
export const INLINE_CAP = 7000;
// Under this much room left after the git doc, the code docs wait for the retry instead of being named in a crumb.
export const CODE_MIN_ROOM = 1000;
// The names of what was not pasted, themselves capped: past this the rest is one count pointing at the doc.
export const NAMED_CAP = 700;
// A cut doc shows only where this much room is left under its title, a cut section where this much is left in the paste.
export const CUT_DOC_ROOM = 200;
export const CUT_SECTION_ROOM = 400;
export const CUT_GIT_ROOM = 300;
export const CUT_NOTE_ROOM = 80;
// The room of the pieces an actor entering a member is owed, beside a call that is let run.
export const ENTRY_ROOM = 3600;
// The workspace root's memory index at a child's main start. Claude Code swaps a hook context past 10,000 characters for a
// path and a preview, so the index is sized last, by what the other parts used, with a 500 margin: its first 60 lines,
// then 6 KB of UTF-8, then the room left, each cut at a line; under the floor, the path alone.
export const MEMORY_ROOM = 9500;
export const MEMORY_LINES = 60;
export const MEMORY_BYTES = 6144;
export const MEMORY_FLOOR = 300;

// ---- the tools ----------------------------------------------------------------------------------------------------
export const EDIT_TOOLS = /^(Write|Edit|MultiEdit|NotebookEdit)$/;
export const SHELL_TOOLS = /^(Bash|PowerShell|Monitor)$/;
export const MCP_TOOL = /^mcp__/;
// A navigation server's two edit tools, by name under any registration (docs-session-pretool.mts NAV_EDIT).
export const NAV_EDIT = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
// A filesystem server's five write tools - the set the config and cross-project guards take - and the keys naming what each
// writes: a write, an edit or an append its `path`, a move its `source` and `destination`, a copy its `destination` alone
// (it only reads its source, so holding the source would be a false edit hold). An edit_file dry run writes nothing.
export const FS_WRITE = /^mcp__.+__(?:write_file|edit_file|move_file|append_file|copy_file)$/;
export const FS_COPY = /^mcp__.+__copy_file$/;
export const FS_PATH_KEYS = Object.freeze(['path', 'source', 'destination']);
export const FS_COPY_KEYS = Object.freeze(['destination']);
export const FS_DRY_RUN = /^mcp__.+__edit_file$/;
// Its symbol lookups, which read code as a Read does - a seat told to locate before it reads may never call Read.
export const NAV_READ = /^mcp__.+__(?:find_symbol|find_referencing_symbols|get_symbols_overview|find_declaration|find_implementations)$/;
// The harness's own readers and the input key naming what each reads: a Grep and an LSP call read code as a Read does, so
// a judge that greps instead of locating skips no part (the user's ruling of 2026-10-22, 'Hold both, steer off Grep').
export const READ_PATH = new Map([['Read', 'file_path'], ['Grep', 'path'], ['LSP', 'filePath']]);
export const GREP_STEER = 'Locate a symbol through the navigation tools your start line orders (LSP first) - Grep is for a literal you already located.';

// ---- the runs -----------------------------------------------------------------------------------------------------
// The main session's RUN - the last orchestration skill it started, typed (UserPromptExpansion) or called (Skill), bare
// only: another plugin's skill is its own. A review run's first Skill call runs with the code docs as context, and a typed one is
// handed them, its first reads bringing the rest (the user's ruling of 2026-10-22, 'Hold its first review skill'); the
// architecture analyzer is handed the architecture doc only inside an architecture quality run, never the map capture's.
export const RUN_NAME = /^(?:(?:alfred-)?(?:capture|loop|task|issue|mode)-[\w-]+|review-code|review-security|code-review|security-review)$/;
// The two loop names are those of older records: a quality run of today goes by its types.
export const REVIEW_RUN = /^(?:review-code|review-security|code-review|security-review|loop-code-quality|loop-architecture-quality)$/; // legacy
export const ARCH_RUN = /^loop-architecture-quality$/; // legacy
// The types a run can review by, and the `part` an older record holds for every type.
export const QUALITY_TYPE = Object.freeze({ architecture: 'architecture-quality', code: 'code-quality', tests: 'test-coverage-quality' });
export const EVERY_TYPE_PART = 'chain';
// A design run in the chat ends in a plan and may never edit a scoped file, so no edit hold hands it the code docs: its
// load is handed them beside the skill's own text and never denied. A seat has its start's.
export const DESIGN_RUN = /^(?:task-design|issue-diagnoser|task-build-from-scratch)$/;
// The run's fields of a record; a member's record never keeps them, since the run is the start project's.
export const RUN_KEYS = ['run', 'parts', 'part', 'runAt', 'runFile', 'runId', 'arch'];
export const RUN_TAIL = 8 * 1024 * 1024;
export const RESUME_ANYWAY = /(?:^|\s)anyway(?:\s|$)/i;
// The openings of a user row nobody typed: hook-prelude.mts harnessPrompt's list, a `!` shell command and its output, and an
// Esc's interrupt marker, which carries no isMeta.
export const HARNESS_ROW = /^\s*(?:<(?:local-command-stdout|local-command-caveat|task-notification|agent-message|cross-session-message|bash-input|bash-stdout|bash-stderr)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message:|Here is a note offered by a side agent\b|\[Request interrupted by user)/;
// A typed reply that only says go on keeps the run (the user's answer of 2026-10-22, 'Keep go-on replies'). English only,
// as the other hooks read.
export const GO_ON = /^\s*(?:continue|go on|proceed|carry on|resume|keep going|yes|ok|okay)[\s.!]*$/i;

// ---- the seats ----------------------------------------------------------------------------------------------------
// The read-only judges: a solution designer, a verifier, the three seats whose findings a preference shapes - the
// code-quality analyzer, the security auditor and the integration reviewer - and the output scoring, which grades a plan
// against the docs its producer read, handed the code docs. The architecture analyzer, which reports smells, is handed
// the architecture doc alone (the user's ruling of 2026-10-22). A bare name is
// the stack's own only where the install stamp records its copy (the copy route). A project's own agent of the same name,
// or another plugin's, is no judge here: like any seat it gets the code docs only where `seatGetsPush` says so.
export const JUDGE = /^(?:[\w-]*solution-designer|[\w-]+-verifier|code-quality-analyzer|security-auditor|integration-reviewer|output-scoring)$/;
export const ARCH_SEAT = /^architecture-analyzer$/;
// The built-in seats that never write: they get no push at their start. A closed set - any other built-in,
// general-purpose among them, may edit. The built-in `web-fetch` seat needs no entry: Claude Code runs SubagentStart hooks
// for it from managed settings only (code.claude.com/docs/en/hooks, 'SubagentStart').
export const READ_ONLY_BUILTINS = Object.freeze(['Explore', 'Plan', 'claude-code-guide', 'statusline-setup']);
// The seats that never touch the project's code - Claude Code's guides - are told no tool order.
export const NO_ORDER_SEAT = /^(?:claude-code-guide|statusline-setup)$/;
// A seat definition's own `tools:` entry (a line, or a list of `- tool` lines under it) inside its frontmatter, the edit
// tools that make a seat write, and the grant of every tool.
export const SEAT_FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
export const SEAT_TOOLS_ENTRY = /^tools:[ \t]*([^\n]*(?:\n[ \t]*-[^\n]*)*)/m;
// The seat's own `disallowedTools:` entry, same shape. A seat denied both Edit and Write cannot write, whatever `tools:` grants.
export const SEAT_DISALLOWED_ENTRY = /^disallowedTools:[ \t]*([^\n]*(?:\n[ \t]*-[^\n]*)*)/m;
export const SEAT_EDIT_TOOL = /(?:^|[\s,"'[-])(?:Edit|Write|MultiEdit|NotebookEdit)(?=$|[\s,"'\]])/;
export const SEAT_ALL_TOOLS = /^["']?\*["']?$/;
// The install stamp and a seat's definition are read this far, which holds the lines and the frontmatter looked for.
export const HEAD_BYTES = 64 * 1024;
// The stamp line of the full copy route, whose seats sit on `picked-agents:` (copiedSeats).
export const STAMP_COPY_ROUTE = /^seats-route:[ \t]*copy[ \t]*$/m;

// ---- the shell ----------------------------------------------------------------------------------------------------
// A reader that prints the whole file, the later stages that print again all they are fed, and the words that cut what a
// reader prints (a pipe into head reads a peek).
export const WHOLE_READER = /^(?:cat|bat|less|more|nl|type|get-content|gc)$/i;
export const PASSES_ALL = /^(?:tee|out-string|out-host)$/i;
export const PARTIAL_WORD = /^(?:head|tail|grep|egrep|fgrep|rg|sed|awk|wc|cut|select-string|sls|select-object)$/i;
export const PARTIAL_FLAG = /^-(?:TotalCount|Head|Tail|First|Last)$/i;
export const RANGE_READER = /^(?:sed|head|tail)$/i;
// The lines `head` and `tail` print with no count.
export const DEFAULT_LINES = 10;
// The shell words that print a file's text, as a Read does; `wc` and `ls` print none of it.
export const SHELL_READ = /^(?:cat|bat|less|more|nl|type|get-content|gc|head|tail|grep|egrep|fgrep|rg|sed|awk|cut|select-string|sls)$/i;
// The shell's grep words, which earn the steer line.
export const SHELL_GREP = /^(?:grep|egrep|fgrep|rg|select-string|sls)$/i;
// The words whose first plain argument is a program or a pattern, no file, and the flags that hand it over otherwise.
export const PROGRAM_WORD = /^(?:grep|egrep|fgrep|rg|sed|awk|select-string|sls)$/i;
export const PROGRAM_FLAG = /^(?:-[ef]|--regexp(?:=.*)?|--file(?:=.*)?|--expression(?:=.*)?|-pattern)$/i;
export const LISTER = /^(?:get-childitem|gci|dir|ls|get-item|gi)$/i;
export const GLOB_CHARS = /[*?[]/;
// A branch made by name (`git branch x`) is a write; the listing forms read.
export const BRANCH_LIST = /^(?:-a|--all|-r|--remotes|-l|--list|-v|-vv|--verbose|--show-current|--contains(?:=.*)?|--no-contains(?:=.*)?|--merged(?:=.*)?|--no-merged(?:=.*)?|--points-at(?:=.*)?|--format(?:=.*)?|--sort(?:=.*)?|--column(?:=.*)?|--color(?:=.*)?|--no-color)$/;
export const APPLY_TO_INDEX = /^(?:--index|--cached|--3way|-3)$/;

// ---- the lock beside a record -------------------------------------------------------------------------------------
// A lock older than the stale time is a dead call's and is taken over; one not had within the wait leaves the call unlocked.
export const LOCK_WAIT_MS = 3000;
export const LOCK_STALE_MS = 10000;
export const LOCK_POLL_MS = 15;

// ---- the reply ----------------------------------------------------------------------------------------------------
export const SENTENCE_END = /[.!?](?=\s|$)/;
export const HOLD_ROUTE = 'read the preferences this reason hands over, then repeat the call';
// The hold denies in every mode: it hands the docs over in its reason and marks them handed before it answers, so a prompt
// would let a Yes run the change before the docs reach the model and a No drop them (a No drops an ask's additionalContext).
// ALFRED_CODE_GUARD_ASK=0 for this one call, as the fresh-session hold's denyOnly does; with no prelude the hold is the same
// deny.
export const DENY_ONLY_ENV = Object.freeze({ ALFRED_CODE_GUARD_ASK: '0' });

// ---- the texts of a start -----------------------------------------------------------------------------------------
// The host's shell traps: each host gets only its own, at the session's and every seat's start. A per-host line is no
// per-OS rule copy (rule-prose.test.mts holds that), and the navigation rule keeps a one-line pointer here.
export const ZSH_LINES = [
  "- zsh aborts the WHOLE command on an unmatched bare path glob, status 1 like a genuine no-match, so an aborted scan reads as 'nothing there': list a path glob that may match nothing with `find <dir> -name '<pat>'`.",
  '- zsh never word-splits `$VAR`, so a command plus flags held in one variable runs as one word - use a function or an array.',
];
export const WINDOWS_LINES = [
  "- On Windows (Git Bash): pass a `/tmp/x` path to native `node` through `cygpath -w` (or write under `$TEMP`); prefix a `git show <rev>:<path>` with `MSYS2_ARG_CONV_EXCL='*'`, or path conversion rewrites it; run PowerShell as a quoted-heredoc (`<<'EOF'`) `.ps1` via `-File \"$(cygpath -w <file>)\"`, never a double-quoted `-Command` (Bash expands its `$_`).",
];
export const MEMORY_NONE = 'Memory: custom, but no memory tool is reachable here - nothing is stored this session; rank one with /capture-preferences tools, or /alfred-code:configure switches to native.';
