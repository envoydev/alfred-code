#!/usr/bin/env node
// Corpus replay - Tier 1b of docs/regression-corpus.plan.md.
//
// The wired guards ship with ~240 hand-written fixtures. Every one of them was invented by the
// same author who wrote the hook, in the same sitting, so they encode the hook's assumptions -
// including the wrong ones. This replays the guards against REAL collected session payloads and
// answers the one question no fixture can: does each gate ever fire on real traffic, and how often.
//
// A gate that blocks 0 of tens of thousands of real payloads is DEAD (the 203-session audit's worst
// finding was exactly that shape). A gate whose rate jumps without a code reason is a false-positive
// engine, and a false positive is worse than a miss: it teaches the model a bypass it then uses on
// the turn that mattered.
//
// The corpus is private session data and is never tracked. This script reads it, and everything it
// writes carries payload HASHES, never payload text - so its output is safe in a public repo.
//
//   node scripts/corpus-replay.mts --corpus docs/session-investigation [--out report.json]
//
// Flags: --jobs N (default: cpus), --hook <substr> (limit), --stops-per-transcript N (default 10),
//        --extract-only (count, do not replay), --limit N (cap replays per route, for a smoke run).

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { blockingStdio } from '../stack/hooks/hook-prelude.mts';

interface RouteBase { hook: string; deny: boolean; always?: boolean; probe?: string; needsTranscript?: boolean; noShell?: boolean }
interface ToolRoute extends RouteBase { event: 'PreToolUse'; tools: string[]; pattern?: string }
type LifecycleEvent = 'SubagentStart' | 'SubagentStop' | 'Stop' | 'UserPromptExpansion' | 'PreCompact' | 'PostModelSwitch'
  | 'UserPromptSubmit' | 'PostToolUse' | 'PostToolUseFailure';
interface LifecycleRoute extends RouteBase { event: LifecycleEvent; tools?: undefined; pattern?: undefined }
type Route = ToolRoute | LifecycleRoute;
type Payload = Record<string, unknown>;
interface Prefix { file: string; upto: number }
interface Job {
  key: string; route: string; hook: string; deny: boolean; always?: boolean | undefined; probe?: string | undefined;
  payload?: Payload; cwd: string; prefix?: Prefix | null;
}
interface Block { type?: string; text?: string; name: string; input?: Payload }
interface TranscriptRow { type?: string; cwd?: string; message?: { content?: string | (Block | null)[] } }
interface Result { key: string; route: string; status: number | null; fired: boolean; error: string }
interface Counts { rows: number; toolUse: number; stops: number; prompts: number; files: number; subagentStops: number }
interface ReplayArgs {
  corpus: string; jobs: number; stops: number; limit: number;
  out?: string | undefined; hook?: string | undefined; extractOnly?: boolean;
}
interface RouteStats { route: string; always: boolean; replayed: number; fired: number; errors: number; firedKeys: string[] }

const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');

// ---------------------------------------------------------------------------
// The wiring. This is the SAME table the installers write into settings.json -
// keep it in step with meta/stack-manifest.json's `hooks` list, which is the
// source of truth. `deny` marks a route whose verdict is a block (exit 2, an ask or a deny); `probe` a LOG-ONLY route, which fires
// when it wrote its own `mode: probe` row of that kind to the hook-blocks ledger; the rest are
// injection routes, where firing means additionalContext came back on stdout.
// ---------------------------------------------------------------------------
// The slash route's matcher, read from the manifest row that wires it - the commands Claude Code would spawn
// the hook for (a regex: its characters are past the exact-list set). Unreadable: every command is replayed.
const UPE_MATCHER = (() => {
  try {
    const manifest: { hooks: { file: string; matcher: string }[] } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
    const row = manifest.hooks
      .find((h) => h.file === 'guard-fresh-session-start.js' && /^@UserPromptExpansion:/.test(h.matcher || ''));
    return row ? new RegExp(row.matcher.slice('@UserPromptExpansion:'.length)) : null;
  } catch { return null; }
})();
const DOC_SERVER_NAMES = ['context7', 'plugin_context7_context7'];
const DOC_TOOL_NAMES = ['query-docs', 'resolve-library-id'];
const HOLD_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task', 'Bash', 'PowerShell', 'Monitor'];
export const ROUTES: Route[] = [
  { hook: 'guard-protected-force-push.js', event: 'PreToolUse', tools: ['Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-catastrophic-rm.js', event: 'PreToolUse', tools: ['Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-read-whole-file.js', event: 'PreToolUse', tools: ['Read', 'Bash', 'PowerShell', 'Monitor'], deny: true },
  { hook: 'guard-secret-value.js', event: 'PreToolUse', tools: ['Read', 'Bash', 'PowerShell', 'Monitor', 'Grep'], deny: true },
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
  // Wired on a regular-expression matcher (`pattern`, the manifest's own), replayed on tool names it matches under any
  // registration (N6, 2026-10-24 - the stack ships no server, so the name is the user's). A bare server spelling is built
  // here, never written - lint check 54 fails on it as literal text.
  // A file server's read tools, the secret guard's fifth read route (audit 2026-10-30 HK-26): a user-registered
  // filesystem server under any registration name.
  { hook: 'guard-secret-value.js', event: 'PreToolUse', deny: true,
    pattern: '^mcp__.+__(read_file|read_text_file|read_multiple_files|read_media_file)$',
    tools: ['filesystem', 'plugin_filesystem_filesystem'].flatMap((s) => ['read_file', 'read_text_file', 'read_multiple_files', 'read_media_file'].map((t) => `mcp__${s}__${t}`)) },
  // The same server's write tools (audit 2026-11-03 SYS-02): the cross-project guard on all four, the config guard on the
  // three that change a file's text.
  { hook: 'guard-cross-project-write.js', event: 'PreToolUse', deny: true,
    pattern: '^mcp__.+__(write_file|edit_file|move_file|create_directory)$',
    tools: ['filesystem', 'plugin_filesystem_filesystem'].flatMap((s) => ['write_file', 'edit_file', 'move_file', 'create_directory'].map((t) => `mcp__${s}__${t}`)) },
  { hook: 'guard-config-protection.js', event: 'PreToolUse', deny: true,
    pattern: '^mcp__.+__(write_file|edit_file|move_file)$',
    tools: ['filesystem', 'plugin_filesystem_filesystem'].flatMap((s) => ['write_file', 'edit_file', 'move_file'].map((t) => `mcp__${s}__${t}`)) },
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
  // replay has no verdict and no injection to count; what it writes is pinned in compact-state.test.mts.
  'guard-fresh-session-start.js::PreCompact':
    'writes COMPACT-STATE and prints nothing - no verdict to replay; the snapshot is pinned in compact-state.test.mts',
  // Wired 2026-10-21. A /model switch saves `to_model` for the window the next offer reads; transcripts hold no such
  // event, and the hook prints nothing - the record is pinned in context-window.test.mts.
  'guard-fresh-session-start.js::PostModelSwitch':
    'saves the switched model id and prints nothing - no verdict to replay; the record is pinned in context-window.test.mts',
  // Wired 2026-10-10 (audit C09). The idle-gap offer reads the clock against the transcript's last reply, so a replay on
  // a later day would read every prompt as idle; it is pinned in compact-state.test.mts.
  'guard-fresh-session-start.js::UserPromptSubmit':
    'judged against the wall clock, so a later replay reads every prompt as idle; the offer is pinned in compact-state.test.mts',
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
// per-call replay never runs; the hold is pinned in compact-state.test.mts.
for (const tool of HOLD_TOOLS) {
  UNEXERCISED[`guard-fresh-session-start.js::PreToolUse:${tool}`] =
    'the hold needs the marker a SessionStart compact writes, which a per-call replay never runs; pinned in compact-state.test.mts';
}

// The data-class guard's routes (the data-class spec; docs/data-class-guard-evidence.md measured 0 asks over 3,111 local Reads and
// 0 denies over its 7 judged queries): an ask is JSON, never an exit 2, and the corpus holds no query that carries project code.
UNEXERCISED['guard-data-class.js::PreToolUse:Read'] =
  'a Read of a dump or a document is the host\'s ask, never an exit 2, and the corpus holds none; the gate fires in guard-data-class-main.test.mts and its asks are counted by guard-data-class-replay.mts';
for (const tool of ['WebSearch', 'WebFetch'].concat(DOC_SERVER_NAMES.flatMap((s) => DOC_TOOL_NAMES.map((t) => `mcp__${s}__${t}`)))) {
  UNEXERCISED[`guard-data-class.js::PreToolUse:${tool}`] =
    'the corpus holds no outside query that carries project code; the gate fires in guard-data-class-main.test.mts';
}

const routeId = (r: { hook: string; event: string }, tool?: string) => `${r.hook}::${r.event}${tool ? ':' + tool : ''}`;

function parseArgs(argv: string[]): ReplayArgs {
  const a: ReplayArgs = { corpus: 'docs/session-investigation', jobs: os.cpus().length, stops: 10, limit: 0 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--corpus') a.corpus = argv[++i] ?? '';
    else if (k === '--out') a.out = argv[++i];
    else if (k === '--jobs') a.jobs = Number(argv[++i]) || 1;
    else if (k === '--hook') a.hook = argv[++i];
    else if (k === '--stops-per-transcript') a.stops = Number(argv[++i]) || 0;
    else if (k === '--limit') a.limit = Number(argv[++i]) || 0;
    else if (k === '--extract-only') a.extractOnly = true;
  }
  return a;
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    // AUDIT/ holds the audit's own write-ups, not collected sessions.
    if (e.isDirectory()) { if (e.name !== 'AUDIT') walk(p, out); }
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

// A subagent's final text: its last assistant row's text blocks (the answer rows above keep only long
// ones, and a subagent's close - the one the SubagentStop gate judges - is often a single short line).
function lastAssistantLine(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    if (line.includes('"type":"assistant"') && line.includes('"text"')) return line;
  }
  return '';
}
function lastAssistantText(line: string): string {
  try {
    const row: { message: { content: unknown } } = JSON.parse(line);
    const c = row.message.content;
    return Array.isArray(c) ? (c as (Block | null)[]).filter((b) => b && b.type === 'text').map((b) => b?.text || '').join('\n') : '';
  } catch { return ''; }
}

// Even spacing that always keeps the LAST point: the final assistant text of a transcript is the
// turn that really ended, and it is the one a Stop gate exists to judge.
function sample(arr: number[], n: number): number[] {
  if (!n || arr.length <= n) return arr;
  const step = (arr.length - 1) / (n - 1);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.round(i * step)] as number);
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// Extraction. One pass per transcript; nothing but the extracted jobs is kept,
// so a 500MB corpus never lands in memory at once.
// ---------------------------------------------------------------------------
export function extract(files: string[], opts: { stops: number }): { jobs: Job[]; counts: Counts } {
  const jobs = new Map<string, Job>();          // dedupe key -> job
  const counts: Counts = { rows: 0, toolUse: 0, stops: 0, prompts: 0, files: 0, subagentStops: 0 };

  for (const file of files) {
    let txt: string;
    try { txt = fs.readFileSync(file, 'utf8'); } catch { continue; }
    counts.files++;
    const lines = txt.split('\n');
    const answerRows: number[] = [];   // every long assistant text
    const typedUserRows: number[] = []; // where the user actually took the turn back
    let cwd = '';
    // A subagent's transcript, and the seat it ran from its sibling .meta.json - what the harness sends as agent_type.
    const sub = /[\\/]subagents[\\/](agent-[^\\/]+)\.jsonl$/.exec(file);
    let agentType: string = '';
    if (sub) { try { agentType = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType || ''; } catch {} }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string;
      if (!line.trim()) continue;
      let o: TranscriptRow;
      try { o = JSON.parse(line); } catch { continue; }
      counts.rows++;
      if (o.cwd) cwd = o.cwd;
      const content = o.message && o.message.content;

      if (o.type === 'assistant' && Array.isArray(content)) {
        for (const b of content) {
          if (b && b.type === 'tool_use') {
            counts.toolUse++;
            for (const r of ROUTES) {
              if (r.event !== 'PreToolUse' || !r.tools.includes(b.name)) continue;
              // A probe route fires on its own ledger row, filed under the payload's session; the seal logs one only in a seat.
              const probe = r.probe ? { session_id: sha(file), agent_type: agentType } : {};
              const payload = { hook_event_name: 'PreToolUse', tool_name: b.name, tool_input: b.input || {}, cwd, ...probe };
              const key = routeId(r, b.name) + '|' + sha(JSON.stringify([b.name, b.input, cwd]));
              if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r, b.name), hook: r.hook, deny: r.deny, probe: r.probe, payload, cwd, prefix: r.needsTranscript ? { file, upto: i } : null });
            }
          }
          // A text block long enough to be a real answer is a Stop point: the turn ended there.
          if (b && b.type === 'text' && String(b.text || '').length > 200) answerRows.push(i);
        }
      }

      const slash = o.type === 'user' && typeof content === 'string' ? /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/.exec(content) : null;
      if (slash && (!UPE_MATCHER || UPE_MATCHER.test(slash[1] as string))) {
        for (const r of ROUTES) {
          if (r.event !== 'UserPromptExpansion') continue;
          const payload = { hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: slash[1], command_args: '', prompt: `/${slash[1]}`, cwd };
          const key = routeId(r) + '|' + sha(JSON.stringify([slash[1], cwd, i]));
          if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, payload, cwd, prefix: r.needsTranscript ? { file, upto: i } : null });
        }
      }
      if (o.type === 'user' && typeof content === 'string' && content.trim() && !content.startsWith('<')) {
        counts.prompts++;
        typedUserRows.push(i);
        for (const r of ROUTES) {
          if (r.event !== 'UserPromptSubmit') continue;
          const payload = { hook_event_name: 'UserPromptSubmit', prompt: content, cwd };
          const key = routeId(r) + '|' + sha(JSON.stringify([content, cwd]));
          if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, always: r.always, payload, cwd, prefix: r.needsTranscript ? { file, upto: i } : null });
        }
      }
    }

    // A Stop fires when the TURN ends, not on every long paragraph: the last answer before the
    // user takes the turn back, plus the final answer of the transcript. Treating every long text
    // block as a stop point fed the gate mid-turn prose - prose that legitimately ends on a
    // question, with work still pending, which is precisely what the gate blocks. The first full
    // run read 45% on that definition; it was measuring the harness, not the hook.
    const stopPoints: number[] = [];
    for (const u of typedUserRows) {
      const prev = answerRows.filter((a) => a < u).pop();
      if (prev !== undefined && !stopPoints.includes(prev)) stopPoints.push(prev);
    }
    const last = answerRows[answerRows.length - 1];
    if (last !== undefined && !stopPoints.includes(last)) stopPoints.push(last);

    const lastText = lastAssistantText(lastAssistantLine(lines));
    if (sub && lastText) {
      counts.subagentStops++;
      for (const r of ROUTES) {
        if (r.event !== 'SubagentStop') continue;
        const payload = { hook_event_name: 'SubagentStop', agent_id: (sub[1] as string).replace(/^agent-/, ''), agent_type: agentType, agent_transcript_path: file, last_assistant_message: lastText, cwd };
        const key = routeId(r) + '|' + sha(file);
        if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, payload, cwd });
      }
    }

    for (const idx of sample(stopPoints, opts.stops)) {
      counts.stops++;
      for (const r of ROUTES) {
        if (r.event !== 'Stop') continue;
        const key = routeId(r) + '|' + sha(file + ':' + idx);
        if (!jobs.has(key)) jobs.set(key, { key, route: routeId(r), hook: r.hook, deny: r.deny, prefix: { file, upto: idx }, cwd });
      }
    }
  }
  return { jobs: [...jobs.values()], counts };
}

// ---------------------------------------------------------------------------
// Replay. Each job is the shipped hook, spawned exactly as the harness spawns
// it. The isolation matters: ALFRED_CODE_DOCS_PATH goes to scratch so no state
// file or hook-block row lands in a real project, and CLAUDE_CONFIG_DIR is empty
// so a real account settings.json model id cannot move a context threshold.
// ---------------------------------------------------------------------------
function makeEnv(scratch: string, cwd: string | undefined): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CLAUDE_PROJECT_DIR: cwd || scratch,
    ALFRED_CODE_DOCS_PATH: path.join(scratch, 'docs'),
    // 2.8.0: the hooks' state and ledgers sit in the data root (stack/hooks/layout.mts) - kept in scratch too
    ALFRED_CODE_DATA_PATH: scratch,
    CLAUDE_CONFIG_DIR: path.join(scratch, 'config'),
    ALFRED_CODE_INSTRUMENT: '0',
    // Once-markers and latches (the SubagentStop hold, the fresh-session latch) land in scratch: in the
    // default os.tmpdir() a second replay would read the first run's markers and pass every repeat.
    ALFRED_CODE_HOOK_LOG_DIR: scratch,
  };
}

function runOne(job: Job, scratch: string): Promise<Result> {
  return new Promise((resolve) => {
    let payload = job.payload;
    let prefixPath = '';
    if (job.prefix) {
      // The transcript the hook would have read at that moment: the real bytes up to this row.
      // Three of the guards size the session's context off it, so a payload WITHOUT it can never
      // fire - the first full run reported two of them dead for exactly that reason.
      const lines = fs.readFileSync(job.prefix.file, 'utf8').split('\n');
      prefixPath = path.join(scratch, 'transcripts', sha(job.key) + '.jsonl');
      fs.writeFileSync(prefixPath, lines.slice(0, job.prefix.upto + 1).join('\n') + '\n');
      payload = payload
        ? { ...payload, transcript_path: prefixPath }
        : { hook_event_name: 'Stop', transcript_path: prefixPath, cwd: job.cwd };
    }
    const child = spawn(process.execPath, [path.join(HOOKS_DIR, job.hook)], {
      env: makeEnv(scratch, job.cwd), stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', () => resolve({ ...job, status: -1, fired: false, error: 'spawn' }));
    child.on('close', (status) => {
      if (prefixPath) { try { fs.unlinkSync(prefixPath); } catch {} }
      // A deny route fires on exit 2, or on an ask or a deny the guard prints (guards ask where a person can answer). A probe route fires when its row landed in the job's own
      // session ledger. An injection route fires when it actually emitted additionalContext - a
      // silent exit 0 is the hook deciding there was nothing to say.
      const probed = () => {
        try {
          return fs.readFileSync(path.join(scratch, 'statistics', 'hook-blocks', `${payload?.session_id}.jsonl`), 'utf8').split('\n')
            .some((l) => { try { const o = JSON.parse(l); return o.mode === 'probe' && o.kind === job.probe; } catch { return false; } });
        } catch { return false; }
      };
      const fired = job.deny ? status === 2 || /"permissionDecision":"(?:ask|deny)"/.test(out) : job.probe ? probed() : /additionalContext/.test(out);
      resolve({ key: job.key, route: job.route, status, fired, error: status !== 0 && status !== 2 ? err.slice(0, 200) : '' });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function pool(jobs: Job[], n: number, scratch: string, onTick?: (done: number, total: number) => void): Promise<Result[]> {
  const results: Result[] = [];
  let i = 0;
  const workers = Array.from({ length: Math.max(1, n) }, async () => {
    while (i < jobs.length) {
      const job = jobs[i++] as Job;
      results.push(await runOne(job, scratch));
      if (onTick && results.length % 500 === 0) onTick(results.length, jobs.length);
    }
  });
  await Promise.all(workers);
  return results;
}

// The rows `<data root>/statistics/hook-blocks/<session>.jsonl` (`<docs-path>/hook-blocks/` before 2.8.0) accumulated in the field, collected with the
// bundles. Small - the ledger shipped recently, so most bundles predate it - but it is ground truth.
function fieldBlocks(corpus: string): Record<string, number> {
  const out: Record<string, number> = {};
  const files: string[] = [];
  (function find(dir: string): void {
    let entries: Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) find(p);
      else if (e.name.endsWith('.jsonl') && (e.name.startsWith('hook-blocks') || path.basename(dir) === 'hook-blocks')) files.push(p);
    }
  })(corpus);
  for (const f of files) {
    let txt: string;
    try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of txt.split('\n')) {
      if (!line.trim()) continue;
      let o: { hook?: string; event?: string; tool?: string };
      try { o = JSON.parse(line); } catch { continue; }
      const k = `${o.hook || '?'}::${o.event || o.tool || '?'}`;
      out[k] = (out[k] || 0) + 1;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv);
  if (!a.corpus) { console.error('corpus-replay: --corpus needs a folder'); process.exit(1); }
  const corpus = path.resolve(a.corpus);
  if (!fs.existsSync(corpus)) { console.error(`corpus not found: ${corpus}`); process.exit(1); }

  const files = walk(corpus);
  process.stderr.write(`extracting from ${files.length} transcripts...\n`);
  const { jobs: all, counts } = extract(files, a);
  const hook = a.hook;
  let jobs = hook ? all.filter((j) => j.route.includes(hook)) : all;

  if (a.limit) {
    const perRoute = new Map<string, number>();
    jobs = jobs.filter((j) => {
      const n = (perRoute.get(j.route) || 0) + 1;
      perRoute.set(j.route, n);
      return n <= a.limit;
    });
  }

  process.stderr.write(`rows ${counts.rows} | tool_use ${counts.toolUse} | stop points ${counts.stops} | prompts ${counts.prompts} | subagent stops ${counts.subagentStops}\n`);
  process.stderr.write(`unique replay jobs: ${jobs.length}\n`);
  if (a.extractOnly) {
    const byRoute: Record<string, number> = {};
    for (const j of jobs) byRoute[j.route] = (byRoute[j.route] || 0) + 1;
    for (const [r, n] of Object.entries(byRoute).sort((x, y) => y[1] - x[1])) console.log(String(n).padStart(7), r);
    return;
  }

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-replay-'));
  fs.mkdirSync(path.join(scratch, 'transcripts'), { recursive: true });
  fs.mkdirSync(path.join(scratch, 'config'), { recursive: true });

  const t0 = Date.now();
  const results = await pool(jobs, a.jobs, scratch, (done, total) =>
    process.stderr.write(`  ${done}/${total} (${Math.round((Date.now() - t0) / 1000)}s)\n`));
  const elapsed = Math.round((Date.now() - t0) / 1000);

  const ALWAYS = new Set(ROUTES.filter((r) => r.always).map((r) => routeId(r)));
  const byRoute = new Map<string, RouteStats>();
  for (const r of results) {
    const s = byRoute.get(r.route) || { route: r.route, always: ALWAYS.has(r.route), replayed: 0, fired: 0, errors: 0, firedKeys: [] };
    s.replayed++;
    if (r.fired) { s.fired++; if (s.firedKeys.length < 25) s.firedKeys.push(r.key.split('|')[1] as string); }
    if (r.error) s.errors++;
    byRoute.set(r.route, s);
  }
  const rows = [...byRoute.values()].sort((x, y) => x.route.localeCompare(y.route));

  console.log('');
  console.log('| route | replayed | fired | rate | errors | verdict |');
  console.log('|---|---:|---:|---:|---:|---|');
  for (const s of rows) {
    const rate = s.replayed ? (s.fired / s.replayed) * 100 : 0;
    const verdict = s.always ? 'by design (always injects)'
      : s.fired === 0 && UNEXERCISED[s.route] ? 'unexercised (declared)'
      : s.fired === 0 ? '**DEAD**'
      : rate > 5 ? '**REVIEW** - high rate for real traffic'
      : 'live';
    console.log(`| ${s.route} | ${s.replayed} | ${s.fired} | ${rate.toFixed(2)}% | ${s.errors} | ${verdict} |`);
  }
  const dead = rows.filter((s) => s.fired === 0 && !s.always && !UNEXERCISED[s.route]);

  // Cross-check against what the guards actually recorded in the FIELD. The replay is a model of
  // how the hooks run; the ledger is what happened. A route the replay calls dead that the field
  // shows firing means the harness has drifted, not that the gate is dead.
  const field = fieldBlocks(corpus);
  if (Object.keys(field).length) {
    console.log('');
    console.log('Field ledger (hook-blocks rows collected with the bundles):');
    for (const [h, n] of Object.entries(field).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${h}`);
  }
  console.log('');
  console.log(`${rows.length} routes, ${results.length} replays in ${elapsed}s. ${dead.length} dead.`);

  if (a.out) {
    // Hashes only - this file is safe to track. A moved verdict names a hash; look it up locally.
    fs.writeFileSync(a.out, JSON.stringify({
      generated: new Date().toISOString().slice(0, 10),
      corpusTranscripts: counts.files, replays: results.length,
      routes: rows.map((s) => ({ route: s.route, replayed: s.replayed, fired: s.fired, errors: s.errors, sampleFiredHashes: s.firedKeys })),
      fieldLedger: field,
    }, null, 2) + '\n');
    process.stderr.write(`wrote ${a.out}\n`);
  }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  process.exitCode = dead.length ? 1 : 0;
}

// The test pins ROUTES against the installer's wiring; running as a script still calls main().
if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename) {
  blockingStdio();
  // A rejection reaches Node's unhandled-rejection handler, which prints it and exits 1.
  void main();
}
