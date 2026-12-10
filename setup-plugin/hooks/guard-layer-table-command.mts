#!/usr/bin/env node
// PostToolUse (AskUserQuestion): a guided-walk ask must follow the PASTED table it asks about.
// init's install phase / configure / validate render each layer's catalog with `stack-select.js --table <layer>`
// and the command body mandates pasting that output before the selection ask. As prose it failed:
// a real setup run asked the agents question naming rows '3-5, 11-19, 32-34' with no table on
// screen, and the user had to answer 'I do not see any table'. The tool result is collapsed in the
// UI, so only the assistant's own text reaches the user.
// Lives in the PLUGIN, not stack/hooks: a fresh install has no stack hooks until its install step.
// Decision tables: `stack-select.js --table <layer>` (proof: its `total: N <layer>` footer), the
// four validate-only audit flags `--redundant`/`--missing`/`--evidence-gaps`/`--judgment` (proof: the
// rendered table's own state words - REDUNDANT/MISSING/DISABLED or JUDGMENT-DROP/JUDGMENT-ADD - since
// those calls redirect to a file and print no footer of their own), and two reports proven by the
// result's closing line - the `plugin-settings.js` report without `--apply`, and validate's install
// audit (`audit-install.js`) without `--json`. Fires only when
// the LATEST such call has no proof in the assistant text after it. The measured skills turn announced 'pasted below'
// three times running with no table, and once in the ask's preview panel, which the user never saw.
// Card item 8 (2026-11-23) moved the paste check FIRST to PreToolUse (holdUnpasted, below): on Claude Code 2.1.330 the
// ask's own message lands 444-539 ms into its PreToolUse hook, so an unpasted ask is held before the user sees it; the
// PostToolUse void described next stays as the net for a row that comes late.
// F4 (the 2026-10-28 workspace run, docs/workspace-layering-evidence.md 'Fix run'): the ask's OWN message - the pasted
// text rows sharing message.id with the AskUserQuestion tool_use - reaches the transcript only after the PreToolUse hooks
// finish, so a paste check there could never see the paste. It runs at PostToolUse, where the message is on disk, and a
// failed check VOIDS the answer: `decision: block` plus `updatedToolOutput`, the tool_response with each answer replaced
// by the void line. The stored result then carries the marker, which is how every reader below tells a denied ask from
// an answered one. A void Claude Code did not apply leaves its `hook_blocking_error` row carrying the marker, so the
// readers take that row as the void too (`recorded`), and the next gate run writes one `void-not-applied` probe row. A
// valve lets the ask through after MAX_DENIALS voids for the same table since the last ANSWERED ask (a re-run table does
// not reset it), so a paste the transcript never shows cannot loop the walk. F27 (the fix run, live): Sonnet answered
// six voids with the table in thinking only, so a paste void prints the table itself in the block reason the user sees,
// and a re-ask of that table after such a void passes unpasted - one void per layer. Inside a typed init / configure / validate
// run that has printed a step banner, a gap in the banner numbers is a note to the model in the run's own numbering
// (2026-11-10: it voided an init answer with configure's '7/12' example), beside a void or alone - never a void itself.
// `guard-layer-table:void` in ALFRED_CODE_HOOKS_OFF switches the void off. A tool_response with no answers object is no
// shape this was measured on: no void.
// PreToolUse (AskUserQuestion) keeps the checks that need no paste: a layer's own selection ask ('Agents: ...', 'Add to
// the installed skills?') inside a walk needs that layer's table to have RUN since the typed prompt - its own valve,
// counted per layer (2.1.7) - and configure step 1's closing ask ('Adjust the installed selection?') needs its
// `update-preflight.js --inventory` table (audit 2026-10-11; proof once pasted: its `total: <n> installed` line).
// exit 2 = block (stderr fed back); exit 0 = allow. Fail-open on anything unreadable.
//
// PreToolUse (Bash), 2026-10-21: a walk that never ASKS gives the gate above nothing to judge. A real init run printed the
// hooks table, narrated 'Next I'll decide which to keep' and moved on; its plugins layer rendered a table of its own
// through `node -e` and went straight to the prerequisite check. Inside a typed init / configure walk the walk's next
// step - a `stack-select.js`, `plugin-settings.js` or installer call - is denied while the latest layer table has no
// answered ask after it, and in init (which walks all five layers) while an earlier layer's table never ran. Each has its
// own valve of three. Any other Bash command leaves before the prelude loads.
// Step 6.5 (the same day): the walk outlives a typed reply. It is found back to the newest TYPED init / configure command
// (a 2MB tail on this path): a typed reply counts as the user's answer where it stands, a harness prompt (a task notice, a
// seat's hand-back, a command's output) is neither, another typed slash command ends the walk, a compaction summary
// starts it again only when it names the walk - and past one init's order check stands down, since the layers walked
// before it are out of the span (hooks track H1) - and an ask the idle timeout closed, or one whose result is an error
// (another hook's denial, a validation error, the user's rejection), is no answer (H2). The layer ask check above
// reads the same span, and only inside such a walk (commands track T2-03: validate's '<Layer>: ...' consent asks were
// denied for a `--table` call validate never makes).
//
// STACK HOOK GATES (2.1.5 M4) - the core's hook-prelude.mts, reached from the plugin root (the core entry ships
// the whole repo). The csv opt-out, `hook_profile: minimal` and a Cursor payload all stand it down
// like any non-protective hook; GATE 4 is skipped (`setUp: false`), since it serves the install walk before any
// install record exists - and such a repo is written nothing (R54), so the block row waits for an installed one.
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'fs';
import os from 'os';
import path from 'path';
const ENTRY_FILE = fileURLToPath(new URL('./guard-layer-table.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

interface Question
{
  question?: unknown;
  options?: { label?: unknown }[] | undefined;
}
interface ToolInput
{
  command?: unknown;
  questions?: Question[] | undefined;
}
interface ToolResponse
{
  is_error?: boolean;
  stdout?: unknown;
  answers?: Record<string, unknown>;
  annotations?: unknown;
}
// `tool_name` and `transcript_path` are read only after the gate below has left on a payload without them.
interface Payload
{
  tool_name: string;
  hook_event_name?: string;
  tool_input?: ToolInput;
  tool_response?: ToolResponse;
  transcript_path: string;
  session_id?: string;
  tool_use_id?: unknown;
  cwd?: string;
}
// One block of a transcript row's content. `id` and `tool_use_id` are always present on a tool_use and a tool_result block.
interface Block
{
  type?: string;
  text?: string;
  name?: string;
  id: string;
  tool_use_id: string;
  input?: ToolInput;
  content?: unknown;
  is_error?: boolean;
  typed?: false | undefined;
}
type Content = string | Block[] | undefined;
interface Row
{
  type?: string;
  isCompactSummary?: boolean;
  isMeta?: boolean;
  message?: { content?: Content };
  toolUseID?: string;
  attachment?: { toolUseID?: string; blockingError?: unknown };
  blockingError?: unknown;
}
// A walk step: a tool_use block, or a typed reply where the user typed one.
interface TypedReply
{
  typed: true;
  name?: undefined;
  id?: undefined;
  input?: undefined;
}
type Use = Block | TypedReply;
interface TableSpec
{
  name: string;
  proof: { test: (text: string) => boolean } | null;
  to?: RegExp;
  from?: RegExp;
  layerAsks?: boolean;
  askProof?: RegExp;
}
interface Printed
{
  printed: string;
  branch?: undefined;
  tableId?: undefined;
  shown?: undefined;
  lead?: undefined;
  line?: undefined;
}
interface Voided
{
  printed?: undefined;
  branch: string;
  tableId?: string;
  shown?: string;
  lead?: string;
  line: string;
}
interface Walk
{
  walk: string | undefined;
  compacted: boolean;
  change: boolean;
  uses: Use[];
  results: Record<string, string>;
  failed: Record<string, boolean>;
}
interface Verdict
{
  decision: string;
  hookSpecificOutput: { permissionDecisionReason: string } & Record<string, unknown>;
}
interface AskOptions
{
  guard: string;
  cls: string;
  route: string;
  env?: NodeJS.ProcessEnv | undefined;
}
interface Prelude
{
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => unknown;
  standDown: (hook: string, env: NodeJS.ProcessEnv, argv: string[], options: { setUp: boolean }) => boolean;
  neverSetUp: () => boolean;
  cursorStandDown: (input: Payload, file: string) => boolean;
  verdictFields: () => Record<string, unknown>;
  guardMode: (input: Payload, env: NodeJS.ProcessEnv, cls: string) => string;
  blockExitCode: (input: Payload, decision: string) => number;
  askOrBlock: (input: Payload, reason: string, options: AskOptions) => string;
  harnessPrompt: (prompt: string) => boolean;
  askTimedOut: (response: string) => boolean;
  partOff: (hook: string, part: string, env: NodeJS.ProcessEnv) => boolean;
  sweepStale: (dir: string, prefix: string) => void;
  canAsk: (input: Payload) => boolean;
  blockVerdict: (input: Payload, reason: string, options: AskOptions) => Verdict;
}
const hostGlobal = global as typeof global & { BLOCK_VERDICT?: Record<string, unknown> | undefined };

const MARKER = 'alfred-code layer-table gate';
const MAX_DENIALS = 3;
const PRINTED = 'the gate printed the table for the user';
const PRELUDE = path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'hook-prelude.mts');

let payload: Payload;
try {
  payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (!payload || typeof payload !== 'object') process.exit(0);
const WALK_STEP = /(?:stack-select|plugin-settings|install[\\/]alfred-code)\.js\b/;
// The scripts whose output is a decision table - printed for the user at PostToolUse Bash (2026-11-10, below).
const TABLE_SCRIPT = /(?:stack-select|workspace|plugin-settings|audit-install|update-preflight)\.js\b/;
const bashCommand = payload.tool_name === 'Bash' ? String((payload.tool_input && payload.tool_input.command) || '') : '';
if (payload.tool_name === 'Bash' && !(payload.hook_event_name === 'PostToolUse' ? TABLE_SCRIPT : WALK_STEP).test(bashCommand)) process.exit(0);

const EVENT = payload.hook_event_name || 'PreToolUse';
let envOf: (env: NodeJS.ProcessEnv, suffix: string) => unknown = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
let unsetRepo = true;
let prelude: Prelude | null = null;
if (IS_MAIN) {
  let off = false;
  try {
    prelude = require(PRELUDE) as Prelude;
    envOf = prelude.envOf;
    off = prelude.standDown('guard-layer-table', process.env, process.argv, { setUp: false });
    unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the gate unchanged, writing no row */ }
  if (off) process.exit(0);
}

// GATE 6: a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require(PRELUDE) as Prelude).cursorStandDown(payload, ENTRY_FILE); } catch { /* no prelude: run */ }
if (cursorOff) process.exit(0);
if (!['AskUserQuestion', 'Bash'].includes(payload.tool_name) || !payload.transcript_path) process.exit(0);

// One block row in the hook-blocks ledger, so this gate's block RATE is measured like every other guard's - in the data
// root's statistics/ (2.8.0, stack/hooks/layout.mts; this plugin's hooks ship apart from it, so the reader is inline).
// Best-effort; a repo never set up gets none.
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const blocksFile = () => path.join(path.resolve(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd(), dataRoot(), 'statistics', 'hook-blocks'),
  `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
const appendRow = (row: Record<string, unknown>) => {
  const file = blocksFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: EVENT, tool: payload.tool_name || '', ...row }) + '\n');
};
// The row names the call (`tool_use_id`) and carries the verdict's `decision`: the stop contract joins a hook's ask to the user's No on it
// by those two fields (`hookAskedCall`), so a No on this gate's prompt is read as a refusal, not as an answer.
function blockRow(reason: string, table: string | undefined) {
  if (unsetRepo) return;
  try { appendRow({ reason: reason.slice(0, 200), detail: { branch: table }, ...(payload.tool_use_id ? { tool_use_id: String(payload.tool_use_id) } : {}), ...verdictFieldsOf() }); } catch { /* telemetry is never allowed to break the gate */ }
}
// The decision, the class and the run of the verdict the gate just wrote (the prelude's verdictFields); {} for a void, which no ask or deny answers.
function verdictFieldsOf() {
  try { return (prelude || (require(PRELUDE) as Prelude)).verdictFields(); } catch { return {}; }
}
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks where a person can answer and denies otherwise; with no
// prelude, today's exit 2. `blockCall` writes the row itself, after the verdict, so an ask row carries the call id and `decision: 'ask'`. A deny keeps the text's own `MARKER: ` lead, which the
// readers below count in a tool result (the valve of three); a prompt names the guard itself, so its text drops the lead.
function blockCall(input: Payload, cls: string, text: string, route: string, branch: string) {
  let code = 2;
  try {
    const p = prelude || (require(PRELUDE) as Prelude);
    const lead = `${MARKER}: `;
    const said = text.startsWith(lead) && p.guardMode(input, process.env, cls) === 'ask' ? text.slice(lead.length) : text;
    code = p.blockExitCode(input, p.askOrBlock(input, said, { guard: 'guard-layer-table', cls, route }));
  }
  catch { process.stderr.write(text); }
  blockRow(text.split('\n')[0] ?? '', branch);
  process.exit(code); // guard-ask: blockCall exit
}
// One probe row per kind and id: a later gate run reads the same transcript again and writes none.
function probeRow(kind: string, id: string, extra: Record<string, unknown> = {}) {
  if (unsetRepo) return;
  try {
    let have = '';
    try { have = fs.readFileSync(blocksFile(), 'utf8'); } catch { /* none yet */ }
    const seen = have.split('\n').some((l) => { try { const o = JSON.parse(l); return o.kind === kind && o.detail && o.detail.id === id; } catch { return false; } });
    if (!seen) appendRow({ mode: 'probe', kind, detail: { id, ...extra } });
  } catch { /* telemetry is never allowed to break the gate */ }
}

const WALK_TAIL = 2 * 1024 * 1024;
const readRows = (tail = 512 * 1024): string[] => {
  const size = fs.statSync(payload.transcript_path).size;
  const start = Math.max(0, size - tail);
  const fd = fs.openSync(payload.transcript_path, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8').split('\n');
  } finally {
    fs.closeSync(fd);
  }
};

const ownId = typeof payload.tool_use_id === 'string' ? payload.tool_use_id : '';

// A trailing-backslash continuation keeps the command on one logical line.
const TABLE_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--table\s+["']?([a-z]+)/;
// validate's own audit battery (no --table footer to prove against - the calls redirect to a file);
// proof is the state word its rendered table is required to print verbatim.
const AUDIT_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--(redundant|missing|evidence-gaps|judgment)\b/;
const AUDIT_PROOF = /\b(REDUNDANT|MISSING|DISABLED|JUDGMENT-DROP|JUDGMENT-ADD)\b/;
// B2 (R3): the ask's own question shows the rows only where a state word stands beside a NAME (an item with a '-', '_', '.'
// or '/' in it: 'MISSING (alfred-x, alfred-y)', 'MISSING: rules/x.md'). A count ('2 MISSING', 'MISSING: 3') names no row.
const AUDIT_ROWS_NAMED = new RegExp(`${AUDIT_PROOF.source}[\\s:(,]*(?:(?:rule|agent|skill|hook|plugin)s?\\s+)?[A-Za-z0-9]+[-_./][\\w./-]*`);
// B2 (R2): an audit that printed nothing - or only the harness's placeholder - has no table to paste, but only where its
// stdout reaches the result: a call that redirects stdout to a file (`> f`, `>> f`, `| tee f`) always reads back empty, and
// its table is the file's, so such a call keeps the state-word proof.
const NO_OUTPUT = /^(?:\(Bash completed with no output\))?$/;
const STDERR_ONLY = /(?:^|[\s;|&])2>\s*(?:&\d|[^\s;|&]+)|[\s;|&]\d?>&\d/g;
const STDOUT_TO_FILE = /(?:^|[\s;|&\d])>>?\s*[^\s&>|;]|&>|\btee\b\s+(?:-a\s+)?[^\s|;&-]/;
const redirectsStdout = (cmd: string) => STDOUT_TO_FILE.test(cmd.replace(STDERR_ONLY, ' '));
// Reports proven by their LAST line in the assistant text. `skip` is the flag that makes the same
// script print no table; `empty` is the all-clear line, which init's install phase and validate pass over silently.
const NEVER = /(?!)/;
const INVENTORY_RE = /update-preflight\.js\b(?:[^\n]|\\\r?\n)*?--inventory\b/;
// F24 (2026-10-28): update's workspace plan prints its project table with a `total: <n> projects` line - a decision table
// only when that line is in its result (a standalone plan prints none).
const WS_PLAN_RE = /workspace\.js\b(?:[^\n]|\\\r?\n)*?\bplan\b/;
const WS_PLAN_PROOF = /total:\s*\d+\s+projects?\b/;
const WS_PLAN_HEADER = /^project\s*\|/;
const LAST_LINE_REPORTS = [
  { re: /plugin-settings\.js\b/, skip: /--apply\b/, empty: /nothing to offer/, name: 'plugin-settings report' },
  { re: /audit-install\.js\b/, skip: /--json\b/, empty: /nothing to report/, name: 'install audit' },
  // configure step 1's inventory table, proven by its `total: <n> installed` line (audit 2026-10-11, session 5e550055).
  { re: INVENTORY_RE, skip: NEVER, empty: NEVER, name: 'install inventory' },
];
// With no table call since the typed prompt there is nothing to prove (M15).
const tableCall = (cmd: string) => TABLE_RE.test(cmd) || AUDIT_RE.test(cmd) || WS_PLAN_RE.test(cmd) || LAST_LINE_REPORTS.some((r) => r.re.test(cmd) && !r.skip.test(cmd));
const tailHasTable = (rs: string[]) => {
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') return false;
    if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_use' && tableCall(String((b.input && b.input.command) || '')))) return true;
  }
  return false;
};

// A layer's selection ask, by the walk's own templates (walk.md): 'Agents: install the marked rows?',
// 'Add to the installed skills?'. The gate above judges a table that RAN; a walk that never ran the
// layer's table at all asked with nothing on screen (the user's report of 2026-10-06: 'No tables with
// hooks, skills, agents, rules are shown'), so such an ask needs that layer's `--table` call since the
// typed prompt - judged only inside a walk (a `stack-select.js` call in the same span).
const LAYERS = 'rules|agents|skills|hooks|plugins';
const LAYER_ASK = new RegExp(`^\\s*(?:(${LAYERS})\\s*:|(?:add to|drop from) the installed (${LAYERS})\\b)`, 'i');
const layersAsked = (input: ToolInput | undefined) => {
  const qs = input && Array.isArray(input.questions) ? input.questions : [];
  const out = new Set<string>();
  for (const q of qs) {
    const m = LAYER_ASK.exec(String((q && q.question) || ''));
    if (m) out.add((m[1] || m[2] || '').toLowerCase());
  }
  return [...out];
};
const unrunLayer = (rs: string[], asked: string[]) => {
  const w = walkSpan(rs);
  if (!w || !w.uses.some((b) => /stack-select\.js\b/.test(String((b.input && b.input.command) || '')))) return null;
  const ran = new Set();
  let denials: Record<string, number> = {};
  for (const b of w.uses) {
    if (b.typed || answeredAsk(w, b)) { denials = {}; continue; }
    const d = b.id in w.results && new RegExp(`${MARKER}: the (${LAYERS}) table never ran`).exec(w.results[b.id] ?? '');
    if (d) denials[d[1] ?? ''] = (denials[d[1] ?? ''] || 0) + 1;
    const m = TABLE_RE.exec(String((b.input && b.input.command) || ''));
    if (m) ran.add((m[1] ?? '').toLowerCase());
  }
  return asked.find((l) => !ran.has(l) && (denials[l] || 0) < MAX_DENIALS) || null;
};

const resultText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.text) || '').join('\n') : '');

// The void's own record: each `hook_blocking_error` row carrying the marker, by its toolUseID. The 2026-10-28 probe
// recorded the field names, not their nesting, so the id is read at the row's top level or under `attachment`.
const blockingRecords = (rs: string[]) => {
  const out = new Map<string, string>();
  for (const line of rs) {
    if (!line.includes('hook_blocking_error') || !line.includes(MARKER)) continue;
    let o: Row;
    try { o = JSON.parse(line); } catch { continue; }
    const a = (o && o.attachment) || {};
    const id = o.toolUseID ?? a.toolUseID;
    if (typeof id !== 'string' || !id) continue;
    const v = a.blockingError ?? o.blockingError;
    out.set(id, typeof v === 'string' && v.includes(MARKER) ? v : line);
  }
  return out;
};
// A stored result as the readers take it: a void Claude Code did not apply is still a void.
const recorded = (records: Map<string, string>, id: string, text: string) => (text.includes(MARKER) || !records.has(id) ? text : `${text}\n${records.get(id)}`);
// The model saw the blind answer beside the reason (the block-only behaviour): one probe row per such ask.
const probeUnapplied = (rs: string[]) => {
  const records = blockingRecords(rs);
  if (!records.size) return;
  for (const line of rs) {
    if (!line.includes('tool_result')) continue;
    let o: Row;
    try { o = JSON.parse(line); } catch { continue; }
    const content = o && o.type === 'user' && o.message && o.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b && b.type === 'tool_result' && records.has(b.tool_use_id) && !resultText(b.content).includes(MARKER)) probeRow('void-not-applied', b.tool_use_id);
    }
  }
};

// One pass back to the typed prompt: the prompt itself, the assistant text, the commands run, and how many of OUR
// denials of `kind` came after the last answered ask - so each check below keeps its own valve of MAX_DENIALS.
const span = (rs: string[], kind: string) => {
  const out: { prompt: string; texts: string[]; commands: string[]; denials: number } = { prompt: '', texts: [], commands: [], denials: 0 };
  const records = blockingRecords(rs);
  const results: Record<string, string> = {};
  let answered = false;
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') { out.prompt = content; break; }
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b) continue;
      if (o.type === 'user' && b.type === 'tool_result') {
        const r = recorded(records, b.tool_use_id, resultText(b.content));
        results[b.tool_use_id] = r;
        if (!answered && r.includes(`${MARKER}: ${kind}`)) out.denials += 1;
      }
      if (o.type !== 'assistant') continue;
      if (b.type === 'text') out.texts.push(b.text || '');
      if (b.type !== 'tool_use') continue;
      if (b.name === 'AskUserQuestion' && b.id !== ownId && b.id in results && !(results[b.id] ?? '').includes(MARKER)) answered = true;
      out.commands.push(String((b.input && b.input.command) || ''));
    }
  }
  return out;
};

// configure step 1's closing ask (its two templates open with this question): the inventory table must have RUN since
// the typed prompt - audit 2026-10-11, session 5e550055 asked 'Installed set is shown above' over a collapsed result.
// Once it ran, the report gate below holds its `total:` line to the assistant text like any other table.
const STEP1_ASK = /^\s*Adjust the installed selection\?/i;
const asksStep1 = (input: ToolInput | undefined) => (input && Array.isArray(input.questions) ? input.questions : []).some((q) => STEP1_ASK.test(String((q && q.question) || '')));

// THE SKELETON (audit 2026-10-11): init (both phases), configure and validate print one `[step n/N - <name>]` banner per step, a
// skipped step's banner with one line saying why. Six of six guided runs in one consuming project skipped banners
// (session 5e550021 printed 6 of 13, 5e550050 2 of 12), and nothing read the clause. Judged only inside such a run once
// it has printed a banner: every step number from the first banner seen since the typed prompt to the highest must have
// printed one. A run that prints none is not judged here (configure step 1's inventory gate catches its first ask).
// setup merged into init on 2026-10-17; init's bootstrap phase prints banners too.
const GUIDED = /\balfred-code:(init|configure|validate)\b/;
const BANNER = /\[step (\d+)\/(\d+) - /g;
const bannerGap = (rs: string[]) => {
  const s = span(rs, 'step banner');
  if (!GUIDED.test(s.prompt) || s.denials >= MAX_DENIALS) return null;
  const seen = new Set<number>();
  let total = 0;
  for (const t of s.texts) for (const m of t.matchAll(BANNER)) { seen.add(Number(m[1])); total = Number(m[2]); }
  if (!seen.size) return null;
  const lo = Math.min(...seen);
  const hi = Math.max(...seen);
  const missing: number[] = [];
  for (let n = lo; n <= hi; n++) if (!seen.has(n)) missing.push(n);
  return missing.length ? { missing, total } : null;
};
const guidedRun = (rs: string[]) => {
  const s = span(rs, 'step banner');
  return GUIDED.test(s.prompt) && s.texts.some((t) => /\[step \d+\/\d+ - /.test(t));
};

// THE NEXT STEP (2026-10-21): a Bash walk step is judged against the walk so far - the latest layer table needs an
// answered ask after it, and init's walk (all five layers, in order) needs every earlier layer's table to have run before
// a later table, the prerequisite check (`--emit`) or the installer. Configure walks only the areas its user picked, so
// it gets the first check alone. Both are judged only since a typed init / configure prompt.
const ORDER = ['rules', 'agents', 'skills', 'hooks', 'plugins'];
const WALKS = /\balfred-code:(init|configure)\b/;
const EMIT_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--emit\b/;
const INSTALL_RE = /install[\\/]alfred-code\.js["']?\s+install\b/;
// The walk's span (step 6.5): rows back to the newest typed init / configure command, its tool calls in order with each
// typed reply as a `{ typed: true }` entry where it stands, and the results by tool_use_id; null outside a walk.
const SLASH_RE = /^\s*(?:<command-(?:message|name)>|\/[A-Za-z][\w:-]*(?:\s|$))/;
const SHELL_ROW_RE = /^\s*<bash-(?:input|stdout|stderr)>/;
let harnessPrompt: (prompt: string) => boolean = () => false;   // no prelude: a harness prompt reads as a typed reply, an answer - the open side
try { harnessPrompt = (require(PRELUDE) as Prelude).harnessPrompt; } catch { /* run without it */ }
let askTimedOut: (response: string) => boolean = () => false;
try { askTimedOut = (require(PRELUDE) as Prelude).askTimedOut; } catch { /* run without it */ }
const rowText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.type === 'text' && x.text) || '').join('\n') : '');
// A configure command typed with a change after its name - '/alfred-code:configure add angular-material skill only' - is
// the layer's answer: configure.md's 'A typed change' puts no layer ask, so the next step is not held for one (2026-12-08).
// The words after the name, less the docs-versioning flag and its value, must hold an add, drop or remove verb.
const DOCS_FLAG_RE = /--docs-versioning(?:=\S*|\s+(?!--)\S+)?/gi;   // the word after it is its value, a bad one too: that run stops on the usage line
const AREA_ASK = /^Which areas to adjust this run\?/;   // configure step 2's ask
const CHANGE_VERB_RE = /(?:^|\s)(?:add|drop|remove)(?=\s|$)/i;
function typedChange(text: string): boolean {
  const tagged = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
  const args = tagged ? tagged[1] ?? '' : text.replace(/^[\s\S]*?alfred-code:configure\b/, '');
  return CHANGE_VERB_RE.test(args.replace(DOCS_FLAG_RE, ' '));
}
// After a compaction the typed command row is still in the transcript before the summary: a configure typed with a change
// keeps it across the summary, unless the run fell back to the area ask before it (deferred minor, 2026-12-08). A row the
// tail does not hold, or another typed slash command first, reads as no change - the walk is judged, the strict side.
function changeBefore(rs: string[], summaryAt: number): boolean {
  let fellBack = false;
  for (let i = summaryAt - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'assistant' && Array.isArray(content)
      && content.some((b) => b && b.name === 'AskUserQuestion' && (b.input?.questions ?? []).some((q) => AREA_ASK.test(String(q?.question ?? ''))))) fellBack = true;
    if (o && o.type === 'user' && o.isCompactSummary) return false;
    if (!(o && o.type === 'user' && typeof content === 'string') || o.isMeta || harnessPrompt(content) || SHELL_ROW_RE.test(content)) continue;
    const walk = WALKS.exec(content);
    if (walk) return walk[1] === 'configure' && !fellBack && typedChange(content);
    if (SLASH_RE.test(content)) return false;
  }
  return false;
}
function walkSpan(rs: string[]): Walk | null {
  const rows: ({ typed: true } | { type: string | undefined; content: Block[] })[] = [];
  let walk: RegExpExecArray | null = null;
  let compacted = false;
  let change = false;
  for (let i = rs.length - 1; i >= 0 && !walk; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && o.isCompactSummary) {
      walk = WALKS.exec(rowText(content));
      if (!walk) return null;
      compacted = true;
      if (walk[1] === 'configure') change = changeBefore(rs, i);
      break;
    }
    if (o && o.type === 'user' && typeof content === 'string') {
      if (o.isMeta || harnessPrompt(content) || SHELL_ROW_RE.test(content)) continue;
      walk = WALKS.exec(content);
      if (walk) { change = walk[1] === 'configure' && typedChange(content); break; }
      if (SLASH_RE.test(content)) return null;
      rows.unshift({ typed: true });
      continue;
    }
    if (Array.isArray(content)) rows.unshift({ type: o.type, content });
  }
  if (!walk) return null;
  const records = blockingRecords(rs);
  const results: Record<string, string> = {};
  const failed: Record<string, boolean> = {};
  const uses: Use[] = [];
  for (const o of rows) {
    if ('typed' in o) { uses.push(o); continue; }
    for (const b of o.content) {
      if (!b) continue;
      if (o.type === 'user' && b.type === 'tool_result') {
        results[b.tool_use_id] = recorded(records, b.tool_use_id, resultText(b.content));
        if (b.is_error === true) failed[b.tool_use_id] = true;
      }
      if (o.type === 'assistant' && b.type === 'tool_use' && b.id !== ownId) uses.push(b);
    }
  }
  return { walk: walk[1], compacted, change, uses, results, failed };
}
// An ask the user answered: a result that is no error (every real answer arrives with is_error false), no denial of
// ours, and no idle timeout's close (ruling S3).
const answeredAsk = (w: Walk, b: Block) => b.name === 'AskUserQuestion' && b.id !== ownId && b.id in w.results && !w.failed[b.id]
  && !(w.results[b.id] ?? '').includes(MARKER) && !askTimedOut(w.results[b.id] ?? '');
function judgeStep(rs: string[], cmd: string) {
  const w = walkSpan(rs);
  if (!w) return;
  const { uses, results } = w;
  const ran = new Set();
  let last = null as { layer: string; at: number } | null;
  let answeredAt = -1;
  // A typed change answers each layer until the run falls back to the area ask ('Walk the areas instead'): from it on,
  // the walk is an ordinary one and is judged as one.
  let change = w.change;
  uses.forEach((b, at) => {
    if (b.typed || answeredAsk(w, b)) answeredAt = at;
    if (change && b.name === 'AskUserQuestion' && (b.input?.questions ?? []).some((q) => AREA_ASK.test(String(q?.question ?? '')))) change = false;
    const m = TABLE_RE.exec(String((b.input && b.input.command) || ''));
    if (m) { last = { layer: (m[1] ?? '').toLowerCase(), at }; ran.add(last.layer); }
  });
  const denials = (kind: string) => uses.slice(answeredAt + 1).filter((b) => !b.typed && b.id in results && (results[b.id] ?? '').includes(`${MARKER}: ${kind}`)).length;
  const deny = (text: string, route: string, branch: string) => {
    blockCall(payload, 'route', text, route, branch);
  };
  const next = TABLE_RE.exec(cmd);
  const nextLayer = next && (next[1] ?? '').toLowerCase();
  if (last && !change && answeredAt < last.at && nextLayer !== last.layer && denials(`the ${last.layer} ask never happened`) < MAX_DENIALS) {
    const Layer = (last.layer[0] ?? '').toUpperCase() + last.layer.slice(1);
    deny(`${MARKER}: the ${last.layer} ask never happened - the ${last.layer} table ran, but no answered question ` +
      `followed it, and the user decides every layer (auto mode included). Do not move on: send ONE message - the step ` +
      `banner, the table output byte-for-byte inside a fenced code block (it is already in your context; do not re-run ` +
      `it), then the layer's selection ask from walk.md ('${Layer}: ...' fresh, 'Add to / Drop from the installed ` +
      `${last.layer}?' in configure). Only after the answer, run this step.\n`,
      'send ONE message - the step banner, the table output byte-for-byte in a fenced code block, then the layer\'s selection ask from walk.md', `${last.layer} ask`);
  }
  if (w.walk !== 'init' || w.compacted) return;
  const upTo = nextLayer ? ORDER.indexOf(nextLayer) : (EMIT_RE.test(cmd) || INSTALL_RE.test(cmd)) ? ORDER.length : -1;
  const missing = ORDER.slice(0, Math.max(upTo, 0)).filter((l) => !ran.has(l));
  if (missing.length && denials('layers never walked') < MAX_DENIALS) {
    deny(`${MARKER}: layers never walked - init walks all five layers in order (rules, agents, skills, hooks, ` +
      `plugins), and the ${missing.join(', ')} table${missing.length > 1 ? 's' : ''} never ran. Walk each missing layer ` +
      `first (walk.md, its three beats): \`node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ` +
      `${missing[0]} ...\` with the walk's other flags, never redirected and never a table of your own (a \`node -e\` ` +
      `script or a hand-written list is no table), its output pasted in a fenced code block, then the layer's ask.\n`,
      `walk each missing layer first (walk.md): node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${missing[0]} - with the walk's other flags, never redirected`, 'layers never walked');
  }
}

// The answers replaced by the void line - null for a shape this was not measured on (no answers object, or an empty one).
const voidedResponse = (resp: ToolResponse | undefined, line: string) => {
  const answers = resp && resp.answers;
  if (!resp || !answers || Object.prototype.toString.call(answers) !== '[object Object]' || !Object.keys(answers).length) return null;
  const out = { ...resp, answers: Object.fromEntries(Object.keys(answers).map((k) => [k, line])) };
  if ('annotations' in resp) out.annotations = {};
  return out;
};

// The decision table a call makes, from its command and its output: `{ name, proof, to?, from? }`, `proof` null for an
// all-clear report (nothing to show), or null for no table call.
function tableSpec(cmd: string, text: string): TableSpec | null {
  const m = TABLE_RE.exec(cmd);
  const am = !m && AUDIT_RE.exec(cmd);
  const report = !m && !am && LAST_LINE_REPORTS.find((r) => r.re.test(cmd) && !r.skip.test(cmd));
  const plan = !m && !am && !report && WS_PLAN_RE.test(cmd) && WS_PLAN_PROOF.test(text);
  if (plan) return { name: 'workspace plan table', proof: WS_PLAN_PROOF, to: WS_PLAN_PROOF, from: WS_PLAN_HEADER };
  if (m) {
    const total = new RegExp(`total:\\s*\\d+\\s+${m[1]}\\b`);
    return { name: `${m[1]} table`, proof: total, to: total, layerAsks: true };
  }
  if (am) {
    const printedNothing = NO_OUTPUT.test(text.trim()) && !redirectsStdout(cmd);
    return { name: `${am[1]} audit`, proof: printedNothing ? null : AUDIT_PROOF, askProof: AUDIT_ROWS_NAMED, layerAsks: true };
  }
  if (report) {
    const last = text.split('\n').map((l) => l.trim()).filter(Boolean).pop();
    // no result read back (a truncated tail) - nothing to prove against, so nothing to void; and an
    // all-clear run printed no table, which the walk skips silently (measured on plugin-settings:
    // every later ask was denied three times over a table that never existed)
    const noTable = !last || report.empty.test(text);
    return { name: report.name, proof: noTable ? null : { test: (t) => t.includes(last) } };
  }
  return null;
}

// What a void prints (F27): a table closed by its total line (`to`) ends there, and the plan starts at its header - the
// update call cats update-workspace.md after the plan, and its preflight lines come before it. A report or an audit,
// whose proof is no closing line, prints whole.
function tableAlone(text: string, { to, from }: { to?: RegExp | undefined; from?: RegExp | undefined }) {
  const lines = text.split('\n');
  let end = lines.length;
  if (to) for (let i = lines.length - 1; i >= 0; i--) if (to.test(lines[i] ?? '')) { end = i + 1; break; }
  const start = from ? Math.max(0, lines.slice(0, end).findIndex((l) => from.test(l))) : 0;
  return lines.slice(start, end).join('\n').trimEnd();
}

// The paste check: walk backwards, collecting assistant text, tool results and our own earlier voids until the latest
// decision-table call. The walk goes on PAST the latest table call, only to count our own voids of that table back to
// the last answered ask (or typed prompt), so re-running the table cannot reset the valve. Returns the void line or null.
function unpasted(rows: string[]): Printed | Voided | null {
  const records = blockingRecords(rows);
  let texts = '';
  let table: TableSpec | null = null;
  const results: Record<string, string> = {};
  const errored = new Set<string>();   // a call a hook denied or that failed printed no table, so it is never the latest one
  // A marker result per tool_use id, and the ids that were asks: only an ask's own void spends the valve - the Bash next-step
  // denial reads 'the <layer> table ran' too (E-batch ws-2).
  const denialTexts = new Map<string, string>();
  const askIds = new Set<string>();
  let stop = false;
  let output = '';    // the table's own output, printed for the user by a void
  let tableId = '';
  let foreignAsk = false;
  for (let i = rows.length - 1; i >= 0 && !stop; i--) {
    let o: Row;
    try { o = JSON.parse(rows[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') break;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b) continue;
      if (o.type === 'assistant' && b.type === 'text' && !table) texts += `\n${b.text || ''}`;
      if (o.type === 'user' && b.type === 'tool_result') {
        const r = recorded(records, b.tool_use_id, resultText(b.content));
        if (r.includes(MARKER)) denialTexts.set(b.tool_use_id, r);
        if (b.is_error) errored.add(b.tool_use_id);
        results[b.tool_use_id] = r;
      }
      if (o.type === 'assistant' && b.type === 'tool_use' && b.name === 'AskUserQuestion') askIds.add(b.id);
      // an ask that errored or timed out decided nothing, so the walk goes on past it (E-batch ws-1)
      if (o.type === 'assistant' && b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id !== ownId
          && b.id in results && !(results[b.id] ?? '').includes(MARKER) && !errored.has(b.id) && !askTimedOut(results[b.id] ?? '')) {
        stop = true;   // an answered ask: a new decision point
        break;
      }
      // B2: an earlier ask about something else (it errored or timed out, or the walk would have stopped above) ends a layer
      // or audit table's judgment - that table belonged to a decision this ask is not part of.
      if (o.type === 'assistant' && b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id !== ownId && !table
          && b.id in results && !(results[b.id] ?? '').includes(MARKER) && !layersAsked(b.input).length) foreignAsk = true;
      if (o.type === 'assistant' && b.type === 'tool_use' && !table && !errored.has(b.id)) {
        table = tableSpec(String((b.input && b.input.command) || ''), results[b.id] || '');
        if (table) { output = tableAlone(results[b.id] || '', table); tableId = b.id; }
      }
    }
  }
  // 2026-11-10: the gate printed this table under its own call, so it was on screen when the user answered.
  if (table && wasPrinted(payload.session_id, tableId)) return { printed: tableId };
  const ours = table ? [...denialTexts].filter(([id, t]) => askIds.has(id) && t.includes(`the ${table.name} ran`)).map(([, t]) => t) : [];
  // A void that printed this table put it on screen, so the re-ask is answered with it in view (F27).
  // B2 (R3): the ask's own question text is on screen too, so an audit ask that names its rows ('Rules: 2 MISSING (alfred-x)') shows them.
  const questions = ((payload.tool_input && payload.tool_input.questions) || []).map((q) => String((q && q.question) || '')).join('\n');
  if (!table || !table.proof || (foreignAsk && table.layerAsks) || ours.length >= MAX_DENIALS || ours.some((t) => t.includes(PRINTED))
      || table.proof.test(texts) || (table.askProof && table.askProof.test(questions))) return null;
  // F27: no text block at all since the table - the measured fact, so the model cannot read it as a paste it made. Six
  // re-asks after such a void held thinking only, whatever the line said, so the gate prints the table itself, in the
  // block reason the user sees in full; the line then asks for the same ask again and nothing else.
  const silent = !texts.trim();
  if (output) return {
    branch: `void ${table.name}`,
    tableId,
    shown: output,
    // Claude Code shows the reason under 'hook returned blocking error', so it opens with a plain line for the user.
    lead: `Alfred: the model's message left out the ${table.name}, so it is printed below - your answer was not used, and the same question comes back next.`,
    line: `${MARKER}: the ${table.name} ran but its output is not in your message - ` +
      (silent ? 'your message held no text at all, only thinking, which is never on screen - the user answered without it'
        : 'the user answered without it on screen') +
      ` - this answer is void; ${PRINTED}; send this same ask again, unchanged - do not re-run or paste the table.`,
  };
  if (silent) return {
    branch: `void ${table.name}`,
    line: `${MARKER}: the ${table.name} ran but its output is not in your message - your message held no text at all, only ` +
      `thinking, and thinking is never on screen - the user answered without it - this answer is void; reply with text ` +
      `first: the step banner, the output byte-for-byte in a fenced block, then this same ask. Do not re-run the table - ` +
      `its output is already in your context.`,
  };
  return {
    branch: `void ${table.name}`,
    line: `${MARKER}: the ${table.name} ran but its output is not in your message - the user answered without it on screen - ` +
      `this answer is void; send ONE message: the step banner, the output byte-for-byte in a fenced block, then this same ` +
      `ask, the first two as reply text before the ask - your thinking is never on screen. Do not re-run the table - its ` +
      `output is already in your context; 'pasted below' or the ask's preview panel is no paste.`,
  };
}

// 2026-11-10 (the user's report on 3.9.2, Windows, Sonnet 5.5: five of eight first asks voided - the table written in
// thinking only): the table is printed for the user when it is MADE, under its own Bash call, through systemMessage -
// on screen above the ask's open dialog (the render check of 2026-11-10, Claude Code 2.1.321) - and the model is told so.
// Once per session and tool id (the marker file, created exclusively); a table past PRINT_MAX prints nothing and the
// paste check stays its gate. `guard-layer-table:print` in ALFRED_CODE_HOOKS_OFF switches it off.
const PRINT_MAX = 9000;
const safeName = (v: unknown) => String(v || '').replace(/[^\w.-]/g, '_');
const printedPath = (session: string | undefined, id: string) => path.join(os.tmpdir(), `alfred-layer-printed-${safeName(session || 'nosession')}-${safeName(id)}`);
const wasPrinted = (session: string | undefined, id: string) => { try { return !!id && fs.existsSync(printedPath(session, id)); } catch { return false; } };
function printTable() {
  const resp = payload.tool_response;
  if (!ownId || !resp || resp.is_error) return;
  const raw = typeof resp === 'string' ? resp : typeof resp.stdout === 'string' ? resp.stdout : '';
  const text = raw.replace(/\r\n/g, '\n');
  if (!text.trim() || !tableCall(bashCommand)) return;
  const spec = tableSpec(bashCommand, text);
  if (!spec || !spec.proof || !spec.proof.test(text)) return;
  const shown = tableAlone(text, spec);
  if (!shown || shown.length > PRINT_MAX) return;
  let off = false;
  try { off = (prelude || (require(PRELUDE) as Prelude)).partOff('guard-layer-table', 'print', process.env); } catch { /* no prelude: print */ }
  if (off) return;
  try { fs.closeSync(fs.openSync(printedPath(payload.session_id, ownId), 'wx')); } catch { return; }
  process.stdout.write(JSON.stringify({
    systemMessage: `Alfred - the ${spec.name}:\n${shown}`,
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `the ${spec.name} is on the user's screen now ` +
      `(printed under this call) - do not paste it again; send the step banner, at most one line, then the ask` },
  }));
  probeRow('layer-table-print', ownId);
  try { if (prelude) prelude.sweepStale(os.tmpdir(), 'alfred-layer-printed-'); } catch { /* housekeeping only */ }
}

// PostToolUse: the ask's own message is on disk now. A missing paste or banner voids the answer.
function voidAsk() {
  const rows = readRows();
  probeUnapplied(rows);
  let off = false;
  try { off = (prelude || (require(PRELUDE) as Prelude)).partOff('guard-layer-table', 'void', process.env); } catch { /* no prelude: the void runs */ }
  if (off || !voidedResponse(payload.tool_response, MARKER)) return;
  const guided = guidedRun(rows);
  if (!tailHasTable(rows) && !guided) return;
  // 2026-11-10 (the user's report on 3.9.2: an init answer voided for a banner gap, with configure's '7/12' example): a gap
  // is a note to the model in the run's own numbering, beside a void or alone - never a void of its own.
  const gap = guided ? bannerGap(rows) : null;
  const note = gap ? `${MARKER}: step ${gap.missing.join(', ')} of ${gap.total} printed no banner; print ` +
    `[step ${gap.missing[0]}/${gap.total} - <step name>] and its one line before the next step` : '';
  let found = tailHasTable(rows) ? unpasted(rows) : null;
  if (found && found.printed !== undefined) {
    printAnswerProbe(found.printed);
    found = null;
  }
  if (!found && !note) return;
  const context = note ? { additionalContext: note } : {};
  if (!found) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', ...context } }));
    return;
  }
  // guard-ask: PostToolUse void
  process.stdout.write(JSON.stringify({ decision: 'block', reason: found.shown ? `${found.lead}\n${found.shown}\n${found.line}` : found.line,
    hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: voidedResponse(payload.tool_response, found.line), ...context } }));
  blockRow(found.line, found.branch);
}

// The answer to a printed table, measured: every answer one of the ask's option labels ('label'), or typed text ('other'
// - the miss signal: a user who did not see the table asks about it). A rejected ask fires no PostToolUse hook
// (measured, Claude Code 2.1.321), so it is never counted here.
function printAnswerProbe(tableId: string) {
  const answers = (payload.tool_response && payload.tool_response.answers) || {};
  const labels = new Set(((payload.tool_input && payload.tool_input.questions) || [])
    .flatMap((q) => ((q && q.options) || []).map((o) => String((o && o.label) || '').trim())));
  const isLabel = (a: unknown) => String(a).split(/,\s*/).every((part) => labels.has(part.trim()));
  const answer = Object.values(answers).every(isLabel) ? 'label' : 'other';
  probeRow('layer-table-print-answer', ownId, { answer, table: tableId });
}

if (payload.tool_name === 'Bash' && EVENT === 'PostToolUse') {
  try { printTable(); } catch { /* fail-open */ }
  process.exit(0);
}
if (payload.tool_name === 'Bash') {
  try {
    const rs = readRows(WALK_TAIL);
    probeUnapplied(rs);
    judgeStep(rs, bashCommand);
  } catch { /* fail-open */ }
  process.exit(0);
}
if (EVENT === 'PostToolUse') {
  try { voidAsk(); } catch { /* fail-open */ }
  process.exit(0);
}
// Card item 8 (2026-11-23): the PostToolUse void threw the user's answer away (a field session, twice). Measured on Claude Code
// 2.1.330 - a PreToolUse probe in three headless runs - a call's own message is not on disk when its PreToolUse hook starts
// but lands 444-539 ms into it, so F4's reading no longer holds: the paste check runs here first, after waiting for the
// ask's own row, and holds an unpasted ask before the user sees it. A row that does not come in time leaves the ask to
// the PostToolUse void, the net.
const ASK_ROW_WAIT_MS = 1500;
const ASK_ROW_STEP_MS = 100;
function ownAskOnDisk() {
  if (!ownId || !payload.transcript_path) return false;
  const needle = `"id":${JSON.stringify(ownId)}`;
  const holds = () => { try { return fs.readFileSync(payload.transcript_path, 'utf8').includes(needle); } catch { return false; } };
  for (const until = Date.now() + ASK_ROW_WAIT_MS; ;) {
    if (holds()) return true;
    if (Date.now() >= until) return false;
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ASK_ROW_STEP_MS); } catch { return false; }
  }
}
// The printed-table marker (printTable's, `wasPrinted` reads it) set for a table the hold's ask prints beside it: the table
// is then on screen when the user answers, so the PostToolUse void leaves a Yes alone and a re-send after a No passes.
function markPrinted(session: string | undefined, id: string) {
  try { fs.closeSync(fs.openSync(printedPath(session, id), 'wx')); } catch { return false; }
  try { if (prelude) prelude.sweepStale(os.tmpdir(), 'alfred-layer-printed-'); } catch { /* housekeeping only */ }
  return true;
}
function holdUnpasted() {
  let off = false;
  try { off = (prelude || (require(PRELUDE) as Prelude)).partOff('guard-layer-table', 'void', process.env); } catch { /* no prelude: the hold runs */ }
  // an ask with no decision table in the tail - nearly every ask - waits for nothing
  if (off || !tailHasTable(readRows()) || !ownAskOnDisk()) return;
  const rows = readRows();
  const found = unpasted(rows);
  if (!found || found.printed !== undefined) return;
  const name = found.branch.replace(/^void /, '');
  const line = `${MARKER}: the ${name} ran but its output is not in your message - this ask was held before the user saw it; ` + (found.shown
    ? `${PRINTED}; send this same ask again, unchanged - do not re-run or paste the table.`
    : 'send ONE message: the step banner, the output byte-for-byte in a fenced block, then this same ask - your thinking is never on screen. Do not re-run the table - its output is already in your context.');
  // The hold keeps the table's systemMessage beside the verdict: one JSON object. It prints the table only where it can write the
  // marker, and that print is what the void and the re-send read. The hold is a route block: at the default level a deny that leads
  // with the route (the print and the marker stand), at level high, where a person can answer, an ask. A hold with no table to
  // print, or one whose marker cannot be written, is a deny at every level - nothing on screen would make a Yes count, and the
  // void would throw it away.
  let verdict = null;
  let asked = false;
  try {
    const p = prelude || (require(PRELUDE) as Prelude);
    asked = Boolean(found.shown && found.tableId && p.canAsk(payload) && markPrinted(payload.session_id, found.tableId));
    verdict = asked
      ? p.blockVerdict(payload, `the ${name} ran but its output is not in the message above - ${PRINTED}. Send this same ask again, unchanged - do not re-run or paste the table.`, { guard: 'guard-layer-table', cls: 'route', route: 'send this same ask again, unchanged - do not re-run or paste the table' })
      : p.blockVerdict(payload, line, { guard: 'guard-layer-table', cls: 'route', route: found.shown ? 'send this same ask again, unchanged - do not re-run or paste the table' : 'send ONE message: the step banner, the output byte-for-byte in a fenced code block, then this same ask', env: { ...process.env, ALFRED_CODE_GUARD_ASK: '0' } });
  } catch { /* no prelude: today's deny */ }
  const output = verdict ? verdict.hookSpecificOutput : { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: line }; // guard-ask fallback: no prelude
  process.stdout.write(JSON.stringify({ ...(found.shown ? { systemMessage: `Alfred - the ${name}:\n${found.shown}` } : {}), hookSpecificOutput: output }));
  blockRow(line, found.branch);
  if (verdict) hostGlobal.BLOCK_VERDICT = { ...hostGlobal.BLOCK_VERDICT, decision: verdict.decision, reason: verdict.hookSpecificOutput.permissionDecisionReason };
  process.exit(verdict ? (prelude || (require(PRELUDE) as Prelude)).blockExitCode(payload, verdict.decision) : 0);
}
try { holdUnpasted(); } catch { /* fail-open: the PostToolUse void is the net */ }
try {
  const rows = readRows();
  probeUnapplied(rows);
  const asked = layersAsked(payload.tool_input);
  // A layer ask is rare, so it alone pays for the walk's 2MB tail.
  const missing = asked.length ? unrunLayer(readRows(WALK_TAIL), asked) : null;
  if (missing) {
    const denial =
      `${MARKER}: the ${missing} table never ran - this ask is the ${missing} layer's selection, and the user decides ` +
      `from the layer's WHOLE catalog. Run \`node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${missing}\` ` +
      `with the walk's other flags (walk.md, per layer beat 2), never redirected, then send ONE message: the step banner, ` +
      `its output byte-for-byte inside a fenced code block, then this same ask.\n`;
    blockCall(payload, 'route', denial, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${missing}, with the walk's other flags, never redirected`, `${missing} table`);
  }
  if (asksStep1(payload.tool_input)) {
    const s = span(rows, 'the install inventory never ran');
    if (!s.commands.some((c) => INVENTORY_RE.test(c)) && s.denials < MAX_DENIALS) {
      const denial =
        `${MARKER}: the install inventory never ran - this is step 1's closing ask, and the user decides it from the ` +
        `inventory table. Run \`node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"\` (after the ` +
        `step-1 read-back), then send ONE message: the step banner, its output byte-for-byte inside a fenced code block, ` +
        `the update-preview line, then this same ask.\n`;
      blockCall(payload, 'route', denial, 'node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json", then send the step banner, its output in a fenced code block and this same ask', 'install inventory');
    }
  }
} catch { /* fail-open */ }
process.exit(0);
