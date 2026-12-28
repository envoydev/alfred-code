#!/usr/bin/env node
// The layer-table gate: a guided-walk ask (init, configure, validate) must follow the PASTED table it asks about. The tool
// result is collapsed in the UI, so only the assistant's own text - or what this gate prints - reaches the user. Its history,
// measurements and known ceilings are in .claude/rules/repo-installer.md ('Table before question').
// Lives in the PLUGIN, not stack/hooks: a fresh install has no stack hooks until its install step.
//
//   PreToolUse AskUserQuestion   holds an ask whose table is not in its message (scripts/layer-table/paste.mts), then the
//                                checks that need no paste: a layer's own selection ask inside a walk needs that layer's
//                                table to have run, and configure step 1's closing ask needs its inventory table
//   PostToolUse AskUserQuestion  the net for a message row that comes late: `decision: block` plus `updatedToolOutput`, each
//                                answer replaced by the void line, so the stored result carries the marker every reader
//                                counts. A gap in a guided run's banner numbers is a note, never a void
//   PreToolUse Bash              a walk that never ASKS gives the checks above nothing to judge: its next step is denied
//                                while the latest layer table has no answered ask after it, and in init while an earlier
//                                layer's table never ran
//   PostToolUse Bash             prints a table for the user when it is made, so the ask after it needs no paste: an audit's rows
//                                from the files it wrote in the run dir too, validate's reconcile table, and a table past the
//                                host's limit cut, with a line naming the file that holds it whole
//
// Each check gives up after MAX_DENIALS for the same table since the last ANSWERED ask, so a paste the transcript never
// shows cannot loop the walk. `guard-layer-table:void` and `guard-layer-table:print` in ALFRED_CODE_HOOKS_OFF switch those
// parts off. Fail-open on anything unreadable.
//
// STACK HOOK GATES (2.1.5 M4) - the core's hook-prelude.mts, reached from the plugin root (the core entry ships
// the whole repo). The csv opt-out, `hook_profile: minimal` and a Cursor payload all stand it down
// like any non-protective hook; GATE 4 is skipped (`setUp: false`), since it serves the install walk before any
// install record exists - and such a repo is written nothing (R54), so the block row waits for an installed one.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT_RE, INVENTORY_RE, MARKER, MAX_DENIALS, PRINT_MAX, PRINTED, RECONCILE_RE, RECONCILE_ROWS, RECONCILE_TOTAL, TABLE_RE, WALK_TAIL } from '../../scripts/layer-table/constants.mts';
import { auditFiles, filesNamed, redirectsStdout } from '../../scripts/layer-table/audit-redirects.mts';
import { auditRows, cutTable, judgmentFirst } from '../../scripts/layer-table/shown.mts';
import { INVENTORY_NEVER_RAN, NAMES_NO_ROW, nextStep, QUESTION_NAMES_NO_ROW, tableNeverRan, type Denial } from '../../scripts/layer-table/denials.mts';
import { namesNoRow } from '../../scripts/layer-table/named.mts';
import { appendRow, EMPTY_MARK, ownAskOnDisk, printedPath, probeRow, probeUnapplied, readBack, readRows, readRunFile, wasEmpty, wasPrinted, writeWhole, type Back } from '../../scripts/layer-table/effects.mts';
import { installerCalls } from '../../scripts/layer-table/installer-call.mts';
import { latestIsShownAudit, tableSpec, unpasted } from '../../scripts/layer-table/paste.mts';
import { layerTableState } from '../../scripts/layer-table/state.mts';
import { bannerGap, guidedRun, inValidate, layersAsked, span, tableCall, tailHasTable } from '../../scripts/layer-table/transcript.mts';
import type { Payload, Prelude, ToolInput, Verdict } from '../../scripts/layer-table/types.mts';
import { BACK_CHUNK_BYTES, BACK_ROWS_MB, BACK_SCAN_BYTES, BACK_SCAN_MS } from '../../scripts/layer-table/typed-constants.mts';
import { dropsBy, farWalk, markOf, typedState, typedStep, typedWalk, UNFOUND, wholeUninstall, type TypedState, type TypedWalk } from '../../scripts/layer-table/typed.mts';
import { catalogOf, type Catalog } from '../../scripts/typed-selection/catalog.mts';
import { tableAlone, unrunLayer, voidedResponse, walkSpan } from '../../scripts/layer-table/walk.mts';
layerTableState.ENTRY_FILE = fileURLToPath(new URL('./guard-layer-table.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(layerTableState.ENTRY_FILE);
const require = createRequire(import.meta.url);

const hostGlobal = global as typeof global & { BLOCK_VERDICT?: Record<string, unknown> | undefined };
const PRELUDE = path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'hook-prelude.mts');
const WALK_STEP = /(?:stack-select|plugin-settings|install[\\/]alfred-code)\.js\b/;
// The steps a typed line holds (typed.mts); an untyped walk is judged on WALK_STEP's alone.
const TYPED_STEP = /(?:stack-select|apply-plan|typed-selection|alfred-code)\.js\b/;
const PRE_STEP = new RegExp(`${WALK_STEP.source}|${TYPED_STEP.source}`);
// The scripts whose output is a decision table - printed for the user at PostToolUse Bash (2026-11-10, below).
const TABLE_SCRIPT = /(?:stack-select|workspace|plugin-settings|audit-install|update-preflight)\.js\b/;
// The print of validate's audit rows, which one call may have made four audits of.
const AUDIT_VIEW = 'audit rows';
// configure step 1's closing ask (its two templates open with this question): the inventory table must have RUN since
// the typed prompt - audit 2026-10-11, session 5e550055 asked 'Installed set is shown above' over a collapsed result.
// Once it ran, the paste check holds its `total:` line to the assistant text like any other table.
const STEP1_ASK = /^\s*Adjust the installed selection\?/i;
const RESEND = 'send this same ask again, unchanged - do not re-run or paste the table';

let prelude: Prelude | null = null;
// The prelude the gate loaded, else a late load; it throws where there is none, and each caller names what holds then.
const loaded = (): Prelude => prelude || (require(PRELUDE) as Prelude);
// A part of the gate switched off in ALFRED_CODE_HOOKS_OFF; with no prelude it runs.
const partOff = (part: string): boolean => { try { return loaded().partOff('guard-layer-table', part, process.env); } catch { return false; } };
const emit = (out: Record<string, unknown>): void => { process.stdout.write(JSON.stringify(out)); };

// The row names the call (`tool_use_id`) and carries the verdict's `decision`: the stop contract joins a hook's ask to the user's No on it
// by those two fields (`hookAskedCall`), so a No on this gate's prompt is read as a refusal, not as an answer.
function blockRow(reason: string, table: string | undefined) {
  if (layerTableState.unsetRepo) return;
  try { appendRow({ reason: reason.slice(0, 200), detail: { branch: table }, ...(layerTableState.payload.tool_use_id ? { tool_use_id: String(layerTableState.payload.tool_use_id) } : {}), ...verdictFieldsOf() }); } catch { /* telemetry is never allowed to break the gate */ }
}
// The decision, the class and the run of the verdict the gate just wrote (the prelude's verdictFields); {} for a void, which no ask or deny answers.
function verdictFieldsOf() {
  try { return loaded().verdictFields(); } catch { return {}; }
}
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks where a person can answer and denies otherwise; with no
// prelude, today's exit 2. `blockCall` writes the row itself, after the verdict, so an ask row carries the call id and `decision: 'ask'`. A deny keeps the text's own `MARKER: ` lead, which the
// readers below count in a tool result (the valve of three); a prompt names the guard itself, so its text drops the lead.
function blockCall(input: Payload, cls: string, text: string, route: string, branch: string) {
  let code = 2;
  try {
    const p = loaded();
    const lead = `${MARKER}: `;
    const said = text.startsWith(lead) && p.guardMode(input, process.env, cls) === 'ask' ? text.slice(lead.length) : text;
    code = p.blockExitCode(input, p.askOrBlock(input, said, { guard: 'guard-layer-table', cls, route }));
  }
  catch { process.stderr.write(text); }
  blockRow(text.split('\n')[0] ?? '', branch);
  process.exit(code); // guard-ask: blockCall exit
}

const asksStep1 = (input: ToolInput | undefined) => (input && Array.isArray(input.questions) ? input.questions : []).some((q) => STEP1_ASK.test(String((q && q.question) || '')));
const pasteFacts = () => {
  const { session_id: session, tool_input: input } = layerTableState.payload;
  return { ownId: layerTableState.ownId, input, askTimedOut: layerTableState.askTimedOut, wasPrinted: (id: string) => wasPrinted(session, id) };
};
const pasteOf = (rows: string[]) => unpasted(rows, { ...pasteFacts(), wasEmpty: (id) => wasEmpty(layerTableState.payload.session_id, id) });
// The printed-table marker (`wasPrinted` reads it), one per session and tool id, created exclusively: the table is then on
// screen when the user answers, so the PostToolUse void leaves the answer alone. False where it cannot be written.
function markPrinted(session: string | undefined, id: string, mark = ''): boolean {
  try { fs.writeFileSync(printedPath(session, id), mark, { flag: 'wx' }); } catch { return false; }
  try { if (prelude) prelude.sweepStale(os.tmpdir(), 'alfred-layer-printed-'); } catch { /* housekeeping only */ }
  return true;
}

// 2026-11-10 (the user's report on 3.9.2, Windows, Sonnet 5.5: five of eight first asks voided - the table written in
// thinking only): the table is printed for the user when it is MADE, under its own Bash call, through systemMessage -
// on screen above the ask's open dialog (the render check of 2026-11-10, Claude Code 2.1.321) - and the model is told so.
// `guard-layer-table:print` in ALFRED_CODE_HOOKS_OFF switches it off.
function printTable(cmd: string) {
  const { tool_response: resp, session_id: session, ownId } = { ...layerTableState.payload, ownId: layerTableState.ownId };
  // a background or cut-off call has not finished: its files and output say nothing yet
  if (!ownId || !resp || resp.is_error || resp.interrupted || resp.backgroundTaskId) return;
  const raw = typeof resp === 'string' ? resp : typeof resp.stdout === 'string' ? resp.stdout : '';
  const text = raw.replace(/\r\n/g, '\n');
  const stderr = typeof resp === 'object' && typeof resp.stderr === 'string' ? resp.stderr : '';
  // Only a command word runs a table script: a heredoc body that names one is text, unless a shell is fed it. A throw
  // prints nothing. `carriedScripts` is the reader the shell guards have for what a shell is handed to run. Named limit: a
  // fed body that ends before the call, or writes the call to a file by an inner heredoc, prints when the output looks
  // like a table.
  const { blankHeredocs, heredocBody, heredocsOf } = require('../../stack/hooks/shell-writes-quote.mts') as typeof import('../../stack/hooks/shell-writes-quote.mts');
  const { carriedScripts } = require('../../stack/hooks/shell-writes-carry.mts') as typeof import('../../stack/hooks/shell-writes-carry.mts');
  const fed = new Set(carriedScripts(cmd).map((s) => s.text.trim()));
  const run = blankHeredocs(cmd, heredocsOf(cmd).filter((h) => !fed.has(heredocBody(cmd, h).trim())));
  if (!tableCall(run) && !RECONCILE_RE.test(run)) return;
  const view = viewOf(run, text, `${text}\n${stderr}`);
  if (!view || partOff('print')) return;
  // nothing to show: no print, and the ask after it needs no paste
  if (!view.shown) { markPrinted(session, ownId, EMPTY_MARK); return; }
  let shown = view.shown;
  let past = '';
  if (shown.length > PRINT_MAX) {
    if (view.name === AUDIT_VIEW) shown = judgmentFirst(shown);
    const file = writeWhole(session, ownId, shown);
    if (!file) return;
    shown = cutTable(shown, PRINT_MAX, file);
    past = `; it is cut: paste the rows past the cut that a question rests on, from ${file}`;
  }
  if (!markPrinted(session, ownId)) return;
  const said = view.name === AUDIT_VIEW
    ? `the audit rows are on the user's screen now (printed under this call) - do not paste the printed rows again${past}; go on with the command's next step`
    : `the ${view.name} is on the user's screen now (printed under this call) - do not paste it again${past}; send the step banner, at most one line, then the ask`;
  emit({ systemMessage: `Alfred - the ${view.name}:\n${shown}`, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: said } });
  probeRow('layer-table-print', ownId);
}

// What a table call has to show: the table in its result, else the one in the files it sent it to (the run dir's alone); an audit's
// rows with their state words; validate's reconcile table. `shown: ''` is an audit with an empty set; null is nothing the gate can show.
function viewOf(run: string, text: string, output: string): { name: string; shown: string } | null {
  const { session_id: session } = layerTableState.payload;
  const read = (files: string[]) => {
    const texts = files.map((file) => readRunFile(file, session));
    return texts.every((t): t is string => t !== null) ? texts : null;
  };
  const reconcile = RECONCILE_RE.exec(run);
  if (reconcile) {
    // one call may have made more layers than one: the print ends at the last layer's total, and an all-empty call prints nothing
    return RECONCILE_ROWS.test(text) ? { name: `${reconcile[1]} reconcile table`, shown: tableAlone(text, { to: RECONCILE_TOTAL }) } : null;
  }
  const spec = tableSpec(run, text);
  if (!spec) return null;
  const audit = AUDIT_RE.test(run) && !TABLE_RE.test(run);
  const sent = audit ? auditFiles(run, text) : [];
  // the result shows the table itself
  if (!sent.length && spec.proof && spec.proof.test(text)) return { name: spec.name, shown: tableAlone(text, spec) };
  const files = read(audit ? sent : redirectsStdout(run) ? filesNamed(run) : []);
  if (!files) return null;
  if (audit) {
    const rows = auditRows(run, files, output);
    return rows === null || (!rows && !files.length) ? null : { name: AUDIT_VIEW, shown: rows };
  }
  // the one file that holds the table's own line: another file the call wrote is never printed
  const tables = files.flatMap((file) => {
    const found = tableSpec(run, file);
    return found?.proof?.test(file) ? [{ name: found.name, shown: tableAlone(file, found) }] : [];
  });
  return tables.length === 1 ? tables[0] ?? null : null;
}

// PostToolUse: the ask's own message is on disk now. A missing paste or banner voids the answer.
function voidAsk() {
  const rows = readRows();
  probeUnapplied(rows);
  if (partOff('void') || !voidedResponse(layerTableState.payload.tool_response, MARKER)) return;
  const guided = guidedRun(rows);
  if (!tailHasTable(rows) && !guided) return;
  // 2026-11-10 (the user's report on 3.9.2: an init answer voided for a banner gap, with configure's '7/12' example): a gap
  // is a note to the model in the run's own numbering, beside a void or alone - never a void of its own.
  const gap = guided ? bannerGap(rows) : null;
  const note = gap ? `${MARKER}: step ${gap.missing.join(', ')} of ${gap.total} printed no banner; print ` +
    `[step ${gap.missing[0]}/${gap.total} - <step name>] and its one line before the next step` : '';
  let found = tailHasTable(rows) ? pasteOf(rows) : null;
  if (found && found.printed !== undefined) {
    printAnswerProbe(found.printed);
    found = null;
  }
  if (!found && !note) return;
  const context = note ? { additionalContext: note } : {};
  if (!found) {
    emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', ...context } });
    return;
  }
  // guard-ask: PostToolUse void
  emit({ decision: 'block', reason: found.shown ? `${found.lead}\n${found.shown}\n${found.line}` : found.line,
    hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: voidedResponse(layerTableState.payload.tool_response, found.line), ...context } });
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

// Whether nothing is left to judge: the table is printed, or the latest set printed as empty and no earlier table needs a paste.
const shownAlready = (rows: string[]) => {
  const found = pasteOf(rows);
  return found ? found.printed !== undefined : unpasted(rows, pasteFacts())?.printed !== undefined;
};

// PreToolUse: an ask whose table is not in the message is held before the user sees it.
function holdUnpasted() {
  // an ask with no decision table in the tail - nearly every ask - waits for nothing, and so does one whose table is printed
  if (partOff('void') || !tailHasTable(readRows()) || shownAlready(readRows()) || !ownAskOnDisk()) return;
  const { payload } = layerTableState;
  const found = pasteOf(readRows());
  if (!found || found.printed !== undefined) return;
  const name = found.branch.replace(/^void /, '');
  const line = `${MARKER}: the ${name} ran but its output is not in your message - this ask was held before the user saw it; ` + (found.shown
    ? `${PRINTED}; ${RESEND}.`
    : 'send ONE message: the step banner, the output byte-for-byte in a fenced block, then this same ask - your thinking is never on screen. Do not re-run the table - its output is already in your context.');
  // The hold keeps the table's systemMessage beside the verdict: one JSON object. It prints the table only where it can write the
  // marker, and that print is what the void and the re-send read. The hold is a route block: at the default level a deny that leads
  // with the route (the print and the marker stand), at level high, where a person can answer, an ask. A hold with no table to
  // print, or one whose marker cannot be written, is a deny at every level - nothing on screen would make a Yes count, and the
  // void would throw it away.
  let verdict: Verdict | null = null;
  try {
    const p = loaded();
    const asked = Boolean(found.shown && found.tableId && p.canAsk(payload) && markPrinted(payload.session_id, found.tableId));
    verdict = asked
      ? p.blockVerdict(payload, `the ${name} ran but its output is not in the message above - ${PRINTED}. Send this same ask again, unchanged - do not re-run or paste the table.`, { guard: 'guard-layer-table', cls: 'route', route: RESEND })
      : p.blockVerdict(payload, line, { guard: 'guard-layer-table', cls: 'route', route: found.shown ? RESEND : 'send ONE message: the step banner, the output byte-for-byte in a fenced code block, then this same ask', env: { ...process.env, ALFRED_CODE_GUARD_ASK: '0' } });
  } catch { /* no prelude: today's deny */ }
  const output = verdict ? verdict.hookSpecificOutput : { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: line }; // guard-ask fallback: no prelude
  // past the host's limit the print is cut, and names the file that holds the table whole
  const whole = found.shown && found.shown.length > PRINT_MAX && found.tableId ? writeWhole(payload.session_id, found.tableId, found.shown) : null;
  const shown = found.shown && whole ? cutTable(found.shown, PRINT_MAX, whole) : found.shown;
  emit({ ...(shown ? { systemMessage: `Alfred - the ${name}:\n${shown}` } : {}), hookSpecificOutput: output });
  blockRow(line, found.branch);
  if (verdict) hostGlobal.BLOCK_VERDICT = { ...hostGlobal.BLOCK_VERDICT, decision: verdict.decision, reason: verdict.hookSpecificOutput.permissionDecisionReason };
  process.exit(verdict ? loaded().blockExitCode(payload, verdict.decision) : 0);
}

// Validate's question after its printed or empty audit is never voided, so it carries the rows it asks about: judged on the
// question before it is shown. With no catalog nothing can be told apart, and the ask goes on.
function holdUnnamed(rows: string[]) {
  const { payload } = layerTableState;
  if (partOff('void') || !inValidate(readRows(WALK_TAIL))) return;
  const names = catalog();
  if (!names || !namesNoRow(payload.tool_input, names) || !latestIsShownAudit(rows, pasteFacts())) return;
  if (span(rows, QUESTION_NAMES_NO_ROW).denials >= MAX_DENIALS) return;
  const { text, route, branch } = NAMES_NO_ROW;
  blockCall(payload, 'route', text, route, branch);
}

// PreToolUse (AskUserQuestion), the checks that need no paste: a layer's ask whose table never ran, and step 1's ask
// without the inventory.
function judgeAsk() {
  const { payload } = layerTableState;
  const rows = readRows();
  probeUnapplied(rows);
  const asked = layersAsked(payload.tool_input);
  // A layer ask is rare, so it alone pays for the walk's 2MB tail.
  const missing = asked.length ? unrunLayer(readRows(WALK_TAIL), asked) : null;
  if (missing) {
    const { text, route, branch } = tableNeverRan(missing);
    blockCall(payload, 'route', text, route, branch);
  }
  holdUnnamed(rows);
  if (!asksStep1(payload.tool_input)) return;
  const s = span(rows, 'the install inventory never ran');
  if (s.commands.some((c) => INVENTORY_RE.test(c)) || s.denials >= MAX_DENIALS) return;
  const { text, route, branch } = INVENTORY_NEVER_RAN;
  blockCall(payload, 'route', text, route, branch);
}

// The catalog the running plugin ships, null where it cannot be read: the line then settles no layer and its consent hold stands.
function catalog(): Catalog | null {
  try { return catalogOf(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'meta', 'stack-graph.json'), 'utf8'))); }
  catch { return null; }
}
// The typed line's own holds. Fail closed: a throw while its steps are judged leaves the command and its words with no call and no answer,
// which holds every writing step.
function typedVerdict(line: TypedWalk, cmd: string): { state: TypedState | null; denial: Denial | null } {
  const judged = (walk: TypedWalk, rows: Catalog | null) => {
    const whole = wholeUninstall(walk, cmd);
    if (whole) return { state: null, denial: whole };
    const state = typedState(walk, rows);
    return { state, denial: TYPED_STEP.test(cmd) ? typedStep(state, cmd) : null };
  };
  try { return judged(line, catalog()); }
  catch { return judged({ ...line, steps: [] }, null); }
}
// The rows the walk is read from: the tail, or further back where the tail holds no typed row and no end of a walk.
function typedRows(tail: string[]): { line: TypedWalk | null; unfound: boolean } {
  if (tail.some(markOf)) return { line: typedWalk(tail), unfound: false };
  let back: Back;
  // A look back that fails is one that found nothing: a removal stays held.
  try { back = readBack((l) => markOf(l) !== null, WALK_TAIL, BACK_ROWS_MB * 1024 * 1024, BACK_SCAN_BYTES, BACK_SCAN_MS, BACK_CHUNK_BYTES); }
  catch { return { line: null, unfound: true }; }
  if ('rows' in back) return { line: typedWalk(back.rows), unfound: false };
  if ('far' in back) return { line: farWalk(back.far), unfound: false };
  return { line: null, unfound: 'unfound' in back };
}
// PreToolUse (Bash): the walk's next step - a typed line's own holds first, then the layers' table and ask.
function judgeStep(cmd: string) {
  const tail = readRows(WALK_TAIL);
  try { probeUnapplied(tail); } catch { /* a count decides nothing */ }
  const { line, unfound } = typedRows(tail);
  const typed = line && typedVerdict(line, cmd);
  const removal = unfound && (dropsBy(cmd) || installerCalls(cmd).some((c) => c.verb === 'uninstall'));
  // The layers' table and ask are judged on the tail alone: the look back serves the typed line's holds.
  const walk = typed?.denial || !WALK_STEP.test(cmd) ? null : walkSpan(tail);
  const denial = typed?.denial ?? (removal ? UNFOUND : walk && nextStep(walk, cmd, typed?.state ?? undefined));
  if (denial) blockCall(layerTableState.payload, 'route', denial.text, denial.route, denial.branch);
}

// The gate's run: the payload, the stand-downs, then the one route its event and tool take. Each route fails open.
function main() {
  try { layerTableState.payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const { payload } = layerTableState;
  if (!payload || typeof payload !== 'object') process.exit(0);
  const isBash = payload.tool_name === 'Bash';
  const cmd = isBash ? String((payload.tool_input && payload.tool_input.command) || '') : '';
  if (isBash && !(payload.hook_event_name === 'PostToolUse' ? TABLE_SCRIPT : PRE_STEP).test(cmd)) process.exit(0);

  layerTableState.EVENT = payload.hook_event_name || 'PreToolUse';
  layerTableState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
  layerTableState.unsetRepo = true;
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
  try { cursorOff = (require(PRELUDE) as Prelude).cursorStandDown(payload, layerTableState.ENTRY_FILE); } catch { /* no prelude: run */ }
  if (cursorOff) process.exit(0);
  if (!['AskUserQuestion', 'Bash'].includes(payload.tool_name) || !payload.transcript_path) process.exit(0);

  layerTableState.ownId = typeof payload.tool_use_id === 'string' ? payload.tool_use_id : '';
  layerTableState.harnessPrompt = () => false;   // no prelude: a harness prompt reads as a typed reply, an answer - the open side
  layerTableState.askTimedOut = () => false;
  try {
    const { harnessPrompt, askTimedOut } = require(PRELUDE) as Prelude;
    Object.assign(layerTableState, { harnessPrompt, askTimedOut });
  } catch { /* run without them */ }

  if (layerTableState.EVENT === 'PostToolUse') {
    try { if (isBash) printTable(cmd); else voidAsk(); } catch { /* fail-open */ }
  }
  else if (isBash) {
    try { judgeStep(cmd); } catch { /* fail-open */ }
  }
  else {
    try { holdUnpasted(); } catch { /* fail-open: the PostToolUse void is the net */ }
    try { judgeAsk(); } catch { /* fail-open */ }
  }
  process.exit(0);
}
main();
