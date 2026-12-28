import type { Route } from './types.mts';

export const FLAG = Object.freeze({
  corpus: '--corpus', out: '--out', jobs: '--jobs', hook: '--hook', stops: '--stops-per-transcript', limit: '--limit', extractOnly: '--extract-only',
});
export const DEFAULT_CORPUS = 'docs/session-investigation';
export const DEFAULT_STOPS = 10;
export const EXIT = Object.freeze({ clean: 0, failed: 1 });

export const META_EXT = '.meta.json';
// The audit's own write-ups, not collected sessions.
export const WRITE_UPS_FOLDER = 'AUDIT';
export const LEDGER_NAME = 'hook-blocks';
export const SUBAGENT_FILE = /[\\/]subagents[\\/](agent-[^\\/]+)\.jsonl$/;
export const TYPED_COMMAND = /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/;
// The manifest row that wires the slash route, and the event its matcher is written behind.
export const SLASH_HOOK = 'guard-fresh-session-start.js';
export const SLASH_EVENT = '@UserPromptExpansion:';

export const HASH_CHARS = 16;
// A text block longer than this is a real answer, so the turn can have ended on it.
export const ANSWER_CHARS = 200;
export const STDERR_CHARS = 200;
export const SAMPLE_HASHES = 25;
export const PROGRESS_EVERY = 500;
// A share of real traffic above this reads as a false-positive engine until someone looks.
export const HIGH_RATE_PERCENT = 5;
export const DENY_EXIT = 2;
export const PRINTED_VERDICT = /"permissionDecision":"(?:ask|deny)"/;
export const INJECTED = /additionalContext/;

// ---------------------------------------------------------------------------
// The wiring. This is the SAME table the installers write into settings.json -
// keep it in step with meta/stack-manifest.json's `hooks` list, which is the
// source of truth. `deny` marks a route whose verdict is a block (exit 2, an ask or a deny); `probe` a LOG-ONLY route, which fires
// when it wrote its own `mode: probe` row of that kind to the hook-blocks ledger; the rest are
// injection routes, where firing means additionalContext came back on stdout.
// ---------------------------------------------------------------------------
const DOC_SERVER_NAMES = ['context7', 'plugin_context7_context7'];
const DOC_TOOL_NAMES = ['query-docs', 'resolve-library-id'];
const HOLD_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task', 'Bash', 'PowerShell', 'Monitor'];
export const ROUTES: Route[] = [
  { hook: 'guard-protected-force-push.js', event: 'PreToolUse', tools: ['Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-catastrophic-rm.js', event: 'PreToolUse', tools: ['Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-read-whole-file.js', event: 'PreToolUse', tools: ['Read', 'Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-secret-value.js', event: 'PreToolUse', tools: ['Read', 'Bash', 'PowerShell', 'Monitor', 'Grep', 'ReadMcpResourceTool'], deny: true },
  { hook: 'guard-unapproved-dispatch.js', event: 'PreToolUse', tools: ['Task', 'Agent', 'SendMessage'], deny: true },
  // The agent cap's lifecycle halves (ALFRED_CODE_MAXIMUM_RUN_AGENTS, 2026-10-27): a start takes a pending file, a stop marks
  // it - state only, no verdict (declared in UNEXERCISED below).
  { hook: 'guard-unapproved-dispatch.js', event: 'SubagentStart', deny: false },
  { hook: 'guard-unapproved-dispatch.js', event: 'SubagentStop', deny: false },
  { hook: 'guard-ungated-commit.js', event: 'PreToolUse', tools: ['Bash', 'PowerShell', 'Monitor'], deny: true },
  // Every MCP server (a forge merge under any server key or plugin), replayed on forge tool names.
  { hook: 'guard-ungated-commit.js', event: 'PreToolUse', deny: true, pattern: '^mcp__.*',
    tools: ['mcp__github__merge_pull_request', 'mcp__work_forge__accept_merge_request', 'mcp__plugin_acme_ado__repo_pull_request_write'] }, // mcp-fixture
  { hook: 'guard-stop-contract.js', event: 'PreToolUse', tools: ['AskUserQuestion'], deny: false, needsTranscript: true },
  // The output-scoring's seal (mode-output-scoring): a seat's hand-back is written to its score file, logged, never decided.
  { hook: 'guard-stop-contract.js', event: 'PreToolUse', tools: ['SubagentHandback'], deny: false, probe: 'scoring-seal' },
  { hook: 'guard-fresh-session-start.js', event: 'PreToolUse', tools: ['Skill'], deny: true, needsTranscript: true },
  { hook: 'guard-cross-project-write.js', event: 'PreToolUse', tools: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-config-protection.js', event: 'PreToolUse', tools: ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-layout-edit.js', event: 'PreToolUse', tools: ['Edit', 'MultiEdit'], deny: true },
  // Wired on a regular-expression matcher (`pattern`, the manifest's own), replayed on tool names it matches under any
  // registration (N6, 2026-10-24 - the stack ships no server, so the name is the user's). A bare server spelling is built
  // here, never written - lint check 54 fails on it as literal text.
  // A file server's read tools, the secret guard's fifth read route (audit 2026-10-30 HK-26): a user-registered
  // filesystem server under any registration name.
  { hook: 'guard-secret-value.js', event: 'PreToolUse', deny: true,
    pattern: '^mcp__.+__(read_file|read_text_file|read_multiple_files|read_media_file|copy_file|move_file|edit_file)$',
    tools: ['filesystem', 'plugin_filesystem_filesystem'].flatMap((s) => ['read_file', 'read_text_file', 'read_multiple_files', 'read_media_file', 'copy_file', 'move_file', 'edit_file'].map((t) => `mcp__${s}__${t}`)) },
  // The same server's write tools (audit 2026-11-03 SYS-02): the cross-project guard on all six (batch 74 added append_file
  // and copy_file), the config guard on the five that change a file's text.
  { hook: 'guard-cross-project-write.js', event: 'PreToolUse', deny: true,
    pattern: '^mcp__.+__(write_file|edit_file|move_file|create_directory|append_file|copy_file)$',
    tools: ['filesystem', 'plugin_filesystem_filesystem'].flatMap((s) => ['write_file', 'edit_file', 'move_file', 'create_directory', 'append_file', 'copy_file'].map((t) => `mcp__${s}__${t}`)) },
  { hook: 'guard-config-protection.js', event: 'PreToolUse', deny: true,
    pattern: '^mcp__.+__(write_file|edit_file|move_file|append_file|copy_file)$',
    tools: ['filesystem', 'plugin_filesystem_filesystem'].flatMap((s) => ['write_file', 'edit_file', 'move_file', 'append_file', 'copy_file'].map((t) => `mcp__${s}__${t}`)) },
  // The data-class guard (the data-class spec, 2026-11-21): a Read of a dump or a business document is the host's ASK (no exit
  // 2), and an outside query naming project code is refused. Both are declared in UNEXERCISED below. A documentation
  // server is the user's, so its names are built here.
  { hook: 'guard-data-class.js', event: 'PreToolUse', tools: ['Read', 'WebSearch', 'WebFetch'], deny: true },
  { hook: 'guard-data-class.js', event: 'PreToolUse', deny: true, pattern: '^mcp__.+__.*(query|search|docs|lookup|resolve).*$',
    tools: DOC_SERVER_NAMES.flatMap((s) => DOC_TOOL_NAMES.map((t) => `mcp__${s}__${t}`)) },
  // The web-command guard (the web-command spec, 2026-12-11): the shell row asks before a command that runs a download, the
  // clipboard or encoded text as code; the record and clipboard rows read what a web result or a clipboard reader printed
  // (one PostToolUse route here) and return no verdict - declared in UNEXERCISED below.
  { hook: 'guard-web-command.js', event: 'PreToolUse', tools: ['Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-web-command.js', event: 'PostToolUse', deny: false, noShell: true },
  // The screen row: any computer-use server, the full-screen and the app_* tools, replayed on tool names built under two server names.
  { hook: 'guard-web-command.js', event: 'PreToolUse', deny: true, pattern: 'mcp__.*__(app_.*|write_clipboard|type|key|hold_key|open_application|request_access|computer_batch|Type|App)',
    tools: ['screen_a', 'plugin_screen_b'].flatMap((s) => ['type', 'key', 'hold_key', 'write_clipboard', 'open_application', 'request_access', 'computer_batch', 'app_type', 'app_key', 'app_batch', 'Type', 'App'].map((t) => `mcp__${s}__${t}`)) },
  // The MCP shell row: a desktop or code server's shell tool, replayed under two server names.
  { hook: 'guard-web-command.js', event: 'PreToolUse', deny: true, pattern: 'mcp__.*__(PowerShell|Shell|execute_shell_command)',
    tools: ['shell_a', 'plugin_shell_b'].flatMap((s) => ['PowerShell', 'Shell', 'execute_shell_command'].map((t) => `mcp__${s}__${t}`)) },
  { hook: 'guard-stop-contract.js', event: 'Stop', deny: true },
  // One stop per recorded SUBAGENT transcript (<session>/subagents/agent-*.jsonl): its final text, the
  // whole file as agent_transcript_path, and agent_type from the sibling .meta.json - the payload the
  // harness sends when that agent finished.
  { hook: 'guard-stop-contract.js', event: 'SubagentStop', deny: true },
  // The slash route (2.1.5 M14): one job per typed command the wired matcher lets through, built from the
  // harness's `<command-name>` marker, with the transcript up to that row.
  { hook: 'guard-fresh-session-start.js', event: 'UserPromptExpansion', deny: false, needsTranscript: true },
  // Writes <data root>/state/sessions/COMPACT-STATE before a compaction and returns nothing - no verdict and no
  // injection for a replay to count, so it is declared in UNEXERCISED below.
  { hook: 'guard-fresh-session-start.js', event: 'PreCompact', deny: false },
  // Saves the session's new model id (the user's ruling of 2026-10-21) and prints nothing - declared in UNEXERCISED below.
  { hook: 'guard-fresh-session-start.js', event: 'PostModelSwitch', deny: false },
  // Injects the budget on EVERY prompt by design - 100% is correct here, not a false-positive rate.
  { hook: 'communication-reminder.js', event: 'UserPromptSubmit', deny: false, always: true },
  // Audit 2026-10-10 C09 / C15: the post-compaction hold, the idle-gap offer and the typed-answer probe (declared below).
  { hook: 'guard-fresh-session-start.js', event: 'PreToolUse', tools: HOLD_TOOLS, deny: true, needsTranscript: true },
  { hook: 'guard-fresh-session-start.js', event: 'UserPromptSubmit', deny: false },
  { hook: 'communication-reminder.js', event: 'PostToolUse', deny: false, probe: 'ask-answer-typed', noShell: true },
  // The output masker (swap 1, 2026-11-11) reads what a command PRINTED, and a failed call's error text - declared below.
  { hook: 'guard-secret-value.js', event: 'PostToolUse', deny: false, noShell: true },
  { hook: 'guard-secret-value.js', event: 'PostToolUseFailure', deny: false, noShell: true },
];
// A route can be silent on the corpus for two very different reasons: the gate is broken, or the
// thing it guards simply never happened. Only the second is acceptable, and declaring it here is
// the point - it costs one line and a reason, and it keeps every UNDECLARED silence loud.
// The evidence a declared route needs is proof the gate CAN fire: its own unit coverage.
export const UNEXERCISED: Record<string, string> = {
  // Wired 2026-10-27 (the agent cap). Each judges the session's own cap files - a resume of a stopped seat, a start taking
  // its pending file, a stop marking it - which a per-call replay never writes; all three are pinned in agent-cap.test.mts.
  'guard-unapproved-dispatch.js::PreToolUse:SendMessage':
    'judged only against a stopped seat\'s cap file, which a per-call replay never writes; pinned in agent-cap.test.mts',
  'guard-unapproved-dispatch.js::SubagentStart':
    'takes the pending file a dispatch wrote and prints at most a count line; pinned in agent-cap.test.mts',
  'guard-unapproved-dispatch.js::SubagentStop':
    'marks the started agent\'s cap file and prints nothing - no verdict to replay; pinned in agent-cap.test.mts',
  // Wired 2026-10-25 (mode-output-scoring). The seal acts only on an output-scoring seat's hand-back, a seat the corpus
  // predates; what it writes is pinned in guard-stop-closes.test.mts ('scoring seal').
  'guard-stop-contract.js::PreToolUse:SubagentHandback':
    'the corpus predates the output-scoring seat; the seal is pinned in guard-stop-closes.test.mts',
  // The config guard judges one thing since complexity stage 1 B11: a write that switches a protective guard off
  // (SYS-01, 2026-11-03), which the corpus predates. The lint-config judge these routes were measured on (2026-09-23, 820
  // transcripts: 29,058 Bash and 1,523 Write payloads, no fire) left with B11. The gate fires on both routes in
  // audit-2026-11-03-guard-asks-config.test.mts.
  'guard-config-protection.js::PreToolUse:Bash':
    'the corpus predates the guard switch-off check, its one check since stage 1 B11; the gate fires in audit-2026-11-03-guard-asks-config.test.mts',
  'guard-config-protection.js::PreToolUse:Write':
    'the corpus predates the guard switch-off check, its one check since stage 1 B11; the gate fires in audit-2026-11-03-guard-asks-config.test.mts',
  'guard-layout-edit.js::PreToolUse:Edit':
    'the corpus predates the layout-edit guard; the gate fires in guard-layout-edit.test.mts',
  'guard-layout-edit.js::PreToolUse:MultiEdit':
    'the corpus predates the layout-edit guard; the gate fires in guard-layout-edit.test.mts',
  'guard-protected-force-push.js::PreToolUse:Bash':
    'no force-push to a protected branch occurred in 21.5k Bash payloads; the gate fires in guard-hooks.test.mts',
  'guard-secret-value.js::PreToolUse:Grep':
    'the corpus predates this matcher - it was wired after a content-mode Grep was measured reading a settings.json the Bash route had just blocked; the gate fires in guard-secret-value.test.mts',
  // The output masker (swap 1, 2026-11-11): it reads what a command PRINTED, and a failed call's error text.
  'guard-secret-value.js::PostToolUse':
    'the corpus holds commands, not their outputs; the canary in guard-secret-value.test.mts',
  'guard-secret-value.js::PostToolUseFailure':
    'the corpus holds commands, not their outputs; the canary in guard-secret-value.test.mts',
  // The PowerShell spelling of the shell route, wired 2026-09-12 after an audit measured 122
  // PowerShell tool calls in a 115-session corpus against six guards matching `Bash` alone. The
  // replay corpus predates the wiring, so it can prove nothing about these six; each fires on its
  // own PowerShell-spelled case in guard-hooks.test.mts / guard-secret-value.test.mts. Delete a line
  // here once the corpus carries a real PowerShell payload for that guard.
  'guard-protected-force-push.js::PreToolUse:PowerShell':
    'the corpus predates this matcher; the gate fires on a PowerShell payload in guard-hooks.test.mts',
  'guard-catastrophic-rm.js::PreToolUse:PowerShell':
    'the corpus predates this matcher; the gate fires on a PowerShell payload in guard-hooks.test.mts',
  'guard-read-whole-file.js::PreToolUse:PowerShell':
    'the corpus predates this matcher; the gate fires on a PowerShell payload in guard-hooks.test.mts',
  'guard-secret-value.js::PreToolUse:PowerShell':
    'the corpus predates this matcher; the gate fires on a PowerShell payload in guard-secret-value.test.mts',
  'guard-ungated-commit.js::PreToolUse:PowerShell':
    'the corpus predates this matcher; the gate fires on a PowerShell payload in guard-hooks.test.mts',
  'guard-cross-project-write.js::PreToolUse:PowerShell':
    'the corpus predates this matcher; the gate fires on a PowerShell payload in guard-hooks.test.mts',
  // Wired 2026-09-19 from a field report on another machine (a fork closed on 'I'll just wait for the
  // pilot fork's completion notification' and dropped its brief). The first replay held 0 of 126 real
  // subagent stops (17 sessions, 6 forks) - no false hold - and 1 of 1 when that close was appended to
  // a real fork transcript; the gate fires in guard-hooks.test.mts.
  'guard-stop-contract.js::SubagentStop':
    'the field-report stop happened on another machine; 0 of 126 local subagent stops held; the gate fires in guard-hooks.test.mts',
  // Wired 2026-09-23 (improvement plan 2.2). The route writes a snapshot file and prints nothing, so a
  // replay has no verdict and no injection to count; what it writes is pinned in compact-state-snapshot.test.mts.
  'guard-fresh-session-start.js::PreCompact':
    'writes COMPACT-STATE and prints nothing - no verdict to replay; the snapshot is pinned in compact-state-snapshot.test.mts',
  // Wired 2026-10-21. A /model switch saves `to_model` for the window the next offer reads; transcripts hold no such
  // event, and the hook prints nothing - the record is pinned in context-window.test.mts.
  'guard-fresh-session-start.js::PostModelSwitch':
    'saves the switched model id and prints nothing - no verdict to replay; the record is pinned in context-window.test.mts',
  // Wired 2026-10-10 (audit C09). The idle-gap offer reads the clock against the transcript's last reply, so a replay on
  // a later day would read every prompt as idle; it is pinned in compact-state-idle-gap.test.mts.
  'guard-fresh-session-start.js::UserPromptSubmit':
    'judged against the wall clock, so a later replay reads every prompt as idle; the offer is pinned in compact-state-idle-gap.test.mts',
  // Wired 2026-10-10 (audit C15 / C07). The replay builds no PostToolUse payload - the corpus holds the calls, not their
  // results; the typed-answer probe is pinned in communication-reminder.test.mts.
  'communication-reminder.js::PostToolUse':
    'the replay builds no PostToolUse payload - the corpus holds the calls, not their results; the typed-answer probe is pinned in communication-reminder.test.mts',
};
// The web-command guard's record and clipboard rows keep a result's lines and say so only on a lure page; the corpus holds the
// calls, not their results. Both rows are pinned in guard-web-command-record.test.mts and guard-web-command-clipboard.test.mts.
UNEXERCISED['guard-web-command.js::PostToolUse'] =
  'the replay builds no PostToolUse payload - the corpus holds the calls, not their results; the record and clipboard rows are pinned in guard-web-command-record.test.mts and guard-web-command-clipboard.test.mts';

// Wired 2026-10-10 (audit C09): the post-compaction hold denies only after a compact start wrote its marker, which a
// per-call replay never runs; the hold is pinned in compact-state-auto-compact.test.mts.
for (const tool of HOLD_TOOLS) {
  UNEXERCISED[`guard-fresh-session-start.js::PreToolUse:${tool}`] =
    'the hold needs the marker a SessionStart compact writes, which a per-call replay never runs; pinned in compact-state-auto-compact.test.mts';
}

// The data-class guard's routes (the data-class spec; docs/data-class-guard-evidence.md measured 0 asks over 3,111 local Reads and
// 0 denies over its 7 judged queries): an ask is JSON, never an exit 2, and the corpus holds no query that carries project code.
UNEXERCISED['guard-data-class.js::PreToolUse:Read'] =
  'a Read of a dump or a document is the host\'s ask, never an exit 2, and the corpus holds none; the gate fires in guard-data-class-main.test.mts and its asks are counted by guard-data-class-replay.mts';
for (const tool of ['WebSearch', 'WebFetch'].concat(DOC_SERVER_NAMES.flatMap((s) => DOC_TOOL_NAMES.map((t) => `mcp__${s}__${t}`)))) {
  UNEXERCISED[`guard-data-class.js::PreToolUse:${tool}`] =
    'the corpus holds no outside query that carries project code; the gate fires in guard-data-class-main.test.mts';
}
