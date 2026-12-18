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
// text rows sharing message.id with the AskUserQuestion tool_use - had not reached the transcript when a PreToolUse check
// first read it, so that check saw no paste. The check ran at PostToolUse, where the message is on disk, and a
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
import { layerTableState } from '../../scripts/layer-table/state.mts';
import type { Payload, Prelude, Printed, Row, TableSpec, ToolInput, Voided, Walk } from '../../scripts/layer-table/types.mts';
import { AUDIT_RE, PRINTED, auditFiles, fileVoidLine, INVENTORY_RE, LAST_LINE_REPORTS, MARKER, MAX_DENIALS, NO_OUTPUT, TABLE_RE, WALK_TAIL, WS_PLAN_HEADER, WS_PLAN_PROOF, WS_PLAN_RE, appendRow, bannerGap, blockingRecords, guidedRun, layersAsked, ownAskOnDisk, printedPath, probeRow, probeUnapplied, readRows, recorded, redirectsStdout, resultText, span, tableCall, tailHasTable, wasPrinted } from '../../scripts/layer-table/rows.mts';
import { AREA_ASK, EMIT_RE, INSTALL_RE, ORDER, answeredAsk, tableAlone, unrunLayer, voidedResponse, walkSpan } from '../../scripts/layer-table/walk.mts';
layerTableState.ENTRY_FILE = fileURLToPath(new URL('./guard-layer-table.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(layerTableState.ENTRY_FILE);
const require = createRequire(import.meta.url);

const hostGlobal = global as typeof global & { BLOCK_VERDICT?: Record<string, unknown> | undefined };
const PRELUDE = path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'hook-prelude.mts');

try {
  layerTableState.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (!layerTableState.payload || typeof layerTableState.payload !== 'object') process.exit(0);
const WALK_STEP = /(?:stack-select|plugin-settings|install[\\/]alfred-code)\.js\b/;
// The scripts whose output is a decision table - printed for the user at PostToolUse Bash (2026-11-10, below).
const TABLE_SCRIPT = /(?:stack-select|workspace|plugin-settings|audit-install|update-preflight)\.js\b/;
const bashCommand = layerTableState.payload.tool_name === 'Bash' ? String((layerTableState.payload.tool_input && layerTableState.payload.tool_input.command) || '') : '';
if (layerTableState.payload.tool_name === 'Bash' && !(layerTableState.payload.hook_event_name === 'PostToolUse' ? TABLE_SCRIPT : WALK_STEP).test(bashCommand)) process.exit(0);

layerTableState.EVENT = layerTableState.payload.hook_event_name || 'PreToolUse';
layerTableState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
layerTableState.unsetRepo = true;
let prelude: Prelude | null = null;
if (IS_MAIN) {
  let off = false;
  try {
    prelude = require(PRELUDE) as Prelude;
    layerTableState.envOf = prelude.envOf;
    off = prelude.standDown('guard-layer-table', process.env, process.argv, { setUp: false });
    layerTableState.unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the gate unchanged, writing no row */ }
  if (off) process.exit(0);
}

// GATE 6: a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require(PRELUDE) as Prelude).cursorStandDown(layerTableState.payload, layerTableState.ENTRY_FILE); } catch { /* no prelude: run */ }
if (cursorOff) process.exit(0);
if (!['AskUserQuestion', 'Bash'].includes(layerTableState.payload.tool_name) || !layerTableState.payload.transcript_path) process.exit(0);
// The row names the call (`tool_use_id`) and carries the verdict's `decision`: the stop contract joins a hook's ask to the user's No on it
// by those two fields (`hookAskedCall`), so a No on this gate's prompt is read as a refusal, not as an answer.
function blockRow(reason: string, table: string | undefined) {
  if (layerTableState.unsetRepo) return;
  try { appendRow({ reason: reason.slice(0, 200), detail: { branch: table }, ...(layerTableState.payload.tool_use_id ? { tool_use_id: String(layerTableState.payload.tool_use_id) } : {}), ...verdictFieldsOf() }); } catch { /* telemetry is never allowed to break the gate */ }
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

layerTableState.ownId = typeof layerTableState.payload.tool_use_id === 'string' ? layerTableState.payload.tool_use_id : '';
const AUDIT_PROOF = /\b(REDUNDANT|MISSING|DISABLED|JUDGMENT-DROP|JUDGMENT-ADD)\b/;
// B2 (R3): the ask's own question shows the rows only where a state word stands beside a NAME (an item with a '-', '_', '.'
// or '/' in it: 'MISSING (alfred-x, alfred-y)', 'MISSING: rules/x.md'). A count ('2 MISSING', 'MISSING: 3') names no row.
const AUDIT_ROWS_NAMED = new RegExp(`${AUDIT_PROOF.source}[\\s:(,]*(?:(?:rule|agent|skill|hook|plugin)s?\\s+)?[A-Za-z0-9]+[-_./][\\w./-]*`);

// configure step 1's closing ask (its two templates open with this question): the inventory table must have RUN since
// the typed prompt - audit 2026-10-11, session 5e550055 asked 'Installed set is shown above' over a collapsed result.
// Once it ran, the report gate below holds its `total:` line to the assistant text like any other table.
const STEP1_ASK = /^\s*Adjust the installed selection\?/i;
const asksStep1 = (input: ToolInput | undefined) => (input && Array.isArray(input.questions) ? input.questions : []).some((q) => STEP1_ASK.test(String((q && q.question) || '')));
layerTableState.harnessPrompt = () => false;   // no prelude: a harness prompt reads as a typed reply, an answer - the open side
try { layerTableState.harnessPrompt = (require(PRELUDE) as Prelude).harnessPrompt; } catch { /* run without it */ }
layerTableState.askTimedOut = () => false;
try { layerTableState.askTimedOut = (require(PRELUDE) as Prelude).askTimedOut; } catch { /* run without it */ }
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
    blockCall(layerTableState.payload, 'route', text, route, branch);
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
  let files: string[] = [];
  let tableCmd = '';   // W2.5: where a redirected audit's table went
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
      if (o.type === 'assistant' && b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id !== layerTableState.ownId
          && b.id in results && !(results[b.id] ?? '').includes(MARKER) && !errored.has(b.id) && !layerTableState.askTimedOut(results[b.id] ?? '')) {
        stop = true;   // an answered ask: a new decision point
        break;
      }
      // B2: an earlier ask about something else (it errored or timed out, or the walk would have stopped above) ends a layer
      // or audit table's judgment - that table belonged to a decision this ask is not part of.
      if (o.type === 'assistant' && b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id !== layerTableState.ownId && !table
          && b.id in results && !(results[b.id] ?? '').includes(MARKER) && !layersAsked(b.input).length) foreignAsk = true;
      if (o.type === 'assistant' && b.type === 'tool_use' && !table && !errored.has(b.id)) {
        table = tableSpec(String((b.input && b.input.command) || ''), results[b.id] || '');
        if (table) {
          tableCmd = String((b.input && b.input.command) || '');
          files = auditFiles(tableCmd, results[b.id] || '');
          output = files.length ? '' : tableAlone(results[b.id] || '', table);
          tableId = b.id;
        }
      }
    }
  }
  // 2026-11-10: the gate printed this table under its own call, so it was on screen when the user answered.
  if (table && wasPrinted(layerTableState.payload.session_id, tableId)) return { printed: tableId };
  const ours = table ? [...denialTexts].filter(([id, t]) => askIds.has(id) && t.includes(`the ${table.name} ran`)).map(([, t]) => t) : [];
  // A void that printed this table put it on screen, so the re-ask is answered with it in view (F27).
  // B2 (R3): the ask's own question text is on screen too, so an audit ask that names its rows ('Rules: 2 MISSING (alfred-x)') shows them.
  const questions = ((layerTableState.payload.tool_input && layerTableState.payload.tool_input.questions) || []).map((q) => String((q && q.question) || '')).join('\n');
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
  if (files.length) return { branch: `void ${table.name}`, line: fileVoidLine(MARKER, table.name, files, silent, tableCmd) };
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
function printTable() {
  const resp = layerTableState.payload.tool_response;
  if (!layerTableState.ownId || !resp || resp.is_error) return;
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
  try { fs.closeSync(fs.openSync(printedPath(layerTableState.payload.session_id, layerTableState.ownId), 'wx')); } catch { return; }
  process.stdout.write(JSON.stringify({
    systemMessage: `Alfred - the ${spec.name}:\n${shown}`,
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `the ${spec.name} is on the user's screen now ` +
      `(printed under this call) - do not paste it again; send the step banner, at most one line, then the ask` },
  }));
  probeRow('layer-table-print', layerTableState.ownId);
  try { if (prelude) prelude.sweepStale(os.tmpdir(), 'alfred-layer-printed-'); } catch { /* housekeeping only */ }
}

// PostToolUse: the ask's own message is on disk now. A missing paste or banner voids the answer.
function voidAsk() {
  const rows = readRows();
  probeUnapplied(rows);
  let off = false;
  try { off = (prelude || (require(PRELUDE) as Prelude)).partOff('guard-layer-table', 'void', process.env); } catch { /* no prelude: the void runs */ }
  if (off || !voidedResponse(layerTableState.payload.tool_response, MARKER)) return;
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
    hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: voidedResponse(layerTableState.payload.tool_response, found.line), ...context } }));
  blockRow(found.line, found.branch);
}

// The answer to a printed table, measured: every answer one of the ask's option labels ('label'), or typed text ('other'
// - the miss signal: a user who did not see the table asks about it). A rejected ask fires no PostToolUse hook
// (measured, Claude Code 2.1.321), so it is never counted here.
function printAnswerProbe(tableId: string) {
  const answers = (layerTableState.payload.tool_response && layerTableState.payload.tool_response.answers) || {};
  const labels = new Set(((layerTableState.payload.tool_input && layerTableState.payload.tool_input.questions) || [])
    .flatMap((q) => ((q && q.options) || []).map((o) => String((o && o.label) || '').trim())));
  const isLabel = (a: unknown) => String(a).split(/,\s*/).every((part) => labels.has(part.trim()));
  const answer = Object.values(answers).every(isLabel) ? 'label' : 'other';
  probeRow('layer-table-print-answer', layerTableState.ownId, { answer, table: tableId });
}

if (layerTableState.payload.tool_name === 'Bash' && layerTableState.EVENT === 'PostToolUse') {
  try { printTable(); } catch { /* fail-open */ }
  process.exit(0);
}
if (layerTableState.payload.tool_name === 'Bash') {
  try {
    const rs = readRows(WALK_TAIL);
    probeUnapplied(rs);
    judgeStep(rs, bashCommand);
  } catch { /* fail-open */ }
  process.exit(0);
}
if (layerTableState.EVENT === 'PostToolUse') {
  try { voidAsk(); } catch { /* fail-open */ }
  process.exit(0);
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
    asked = Boolean(found.shown && found.tableId && p.canAsk(layerTableState.payload) && markPrinted(layerTableState.payload.session_id, found.tableId));
    verdict = asked
      ? p.blockVerdict(layerTableState.payload, `the ${name} ran but its output is not in the message above - ${PRINTED}. Send this same ask again, unchanged - do not re-run or paste the table.`, { guard: 'guard-layer-table', cls: 'route', route: 'send this same ask again, unchanged - do not re-run or paste the table' })
      : p.blockVerdict(layerTableState.payload, line, { guard: 'guard-layer-table', cls: 'route', route: found.shown ? 'send this same ask again, unchanged - do not re-run or paste the table' : 'send ONE message: the step banner, the output byte-for-byte in a fenced code block, then this same ask', env: { ...process.env, ALFRED_CODE_GUARD_ASK: '0' } });
  } catch { /* no prelude: today's deny */ }
  const output = verdict ? verdict.hookSpecificOutput : { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: line }; // guard-ask fallback: no prelude
  process.stdout.write(JSON.stringify({ ...(found.shown ? { systemMessage: `Alfred - the ${name}:\n${found.shown}` } : {}), hookSpecificOutput: output }));
  blockRow(line, found.branch);
  if (verdict) hostGlobal.BLOCK_VERDICT = { ...hostGlobal.BLOCK_VERDICT, decision: verdict.decision, reason: verdict.hookSpecificOutput.permissionDecisionReason };
  process.exit(verdict ? (prelude || (require(PRELUDE) as Prelude)).blockExitCode(layerTableState.payload, verdict.decision) : 0);
}
try { holdUnpasted(); } catch { /* fail-open: the PostToolUse void is the net */ }
try {
  const rows = readRows();
  probeUnapplied(rows);
  const asked = layersAsked(layerTableState.payload.tool_input);
  // A layer ask is rare, so it alone pays for the walk's 2MB tail.
  const missing = asked.length ? unrunLayer(readRows(WALK_TAIL), asked) : null;
  if (missing) {
    const denial =
      `${MARKER}: the ${missing} table never ran - this ask is the ${missing} layer's selection, and the user decides ` +
      `from the layer's WHOLE catalog. Run \`node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${missing}\` ` +
      `with the walk's other flags (walk.md, per layer beat 2), never redirected, then send ONE message: the step banner, ` +
      `its output byte-for-byte inside a fenced code block, then this same ask.\n`;
    blockCall(layerTableState.payload, 'route', denial, `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table ${missing}, with the walk's other flags, never redirected`, `${missing} table`);
  }
  if (asksStep1(layerTableState.payload.tool_input)) {
    const s = span(rows, 'the install inventory never ran');
    if (!s.commands.some((c) => INVENTORY_RE.test(c)) && s.denials < MAX_DENIALS) {
      const denial =
        `${MARKER}: the install inventory never ran - this is step 1's closing ask, and the user decides it from the ` +
        `inventory table. Run \`node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json"\` (after the ` +
        `step-1 read-back), then send ONE message: the step banner, its output byte-for-byte inside a fenced code block, ` +
        `the update-preview line, then this same ask.\n`;
      blockCall(layerTableState.payload, 'route', denial, 'node "$TMP/repo/scripts/update-preflight.js" --inventory "$TMP/installed.json", then send the step banner, its output in a fenced code block and this same ask', 'install inventory');
    }
  }
} catch { /* fail-open */ }
process.exit(0);
