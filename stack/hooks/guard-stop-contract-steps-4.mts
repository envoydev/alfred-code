// guard-stop-contract-steps-4.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AskOption, Edit, MessageRow, Payload, Prelude, Row, Run, ShellStep, Why } from './guard-stop-contract-types.mts';
import { readTail } from './guard-stop-contract-io.mts';
import { DISPATCH_TOOL_RE, DONE_GATE_SKILL_RE, EDIT_TOOL_RE, GIT_OWN_RE, MAKES_WHAT_RE, NAV_EDIT_RE, NG_RED_RE, NOT_A_RUN_CMD_RE, NO_CONTENT_VERB_RE, RED_SUMMARY_RE, RUN_OUTPUT_RE, RUN_WRAPPER_RE, SHELL_TOOL_RE, SKIPPED_RE, SKIP_MARKER_RE, buildTestKind, buildTestRun, ignoredEdits, stripWrappers } from './guard-stop-contract-runs.mts';
import { stopsRun } from './guard-stop-contract-credentials.mts';
import { DECIDE_HOLD_RE, recommendsLoss, AUTO_CLAUSE_SPLIT_RE, AUTO_DEFERRAL_RE, AUTO_FORWARD_ACT_RE, AUTO_FRESH_RE, AUTO_HOLD_OPEN_RE, AUTO_NEXT_ACT_RE, AUTO_PICK_SCOPE_RE, AUTO_SERIES_RE, AUTO_TICKET_KEY_RE, AUTO_UPLOADS_ACT_RE, AUTO_UPLOADS_LOCAL_RE, AUTO_UPLOADS_MORE_RE, withoutStaleCounts, HOLD_ALONE_RE, NEGATED_ACT_LIST_RE, MARK_TAIL_RE, PROSE_FILE_RE, SEND_NAMES_RE, USER_FACT_RE, WAIT_DESIGN_HINT, WAIT_DESIGN_RE, WAIT_HELD_RE, WAIT_LEAD_RE, WAIT_REASON_END_RE, WAIT_UNDO_OBJECT_RE, WAIT_UNDO_RE, WAIT_WHY_MAX, actsOnAsked, actsOnQuestion, approvalClause, autoBilled, cutAtDeferral, gradeUnderPass, isPlanApproval, isTypedTurn, mtimeOf, rowText, typedText, waitsForUser } from './guard-stop-contract-patterns.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { walkBack } from './guard-stop-contract-steps-2.mts';
import { ledgerRow } from './guard-stop-contract-steps-1.mts';

// A shell call, as ordered steps: { index, run } for a segment that ran something, { index, file,
// make, del, mkdir } for a written path, resolved from `root` through the call's own `cd`s - `make` a
// whole-file write, `del` a removal (`rm`, a move's source), `mkdir` a directory made (no edit, only
// what a later removal can undo). Without shell-writes.mts beside the hook, the whole call is one run.
function shellSteps(ctx: StopContractContext, command: unknown, root: string): ShellStep[] {
  const cmd = String(command || '');
  if (!ctx.shellWrites) return cmd.trim() ? [{ index: 0, run: cmd.trim().replace(/\s+/g, ' ').slice(0, 60) }] : [];
  const scan = ctx.shellWrites.scanShell(cmd);
  const chars = scan.command.split('');
  for (const [a, b] of scan.quoted) for (let i = a; i < b; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
  const masked = chars.join('').replace(/\d*[<>]&\d*-?|&>>?/g, (m: string) => ' '.repeat(m.length));
  const cuts: Array<{ index: number, 0: string }> = [...masked.matchAll(/&&|\|\||[;|&\n]/g)];
  const out: ShellStep[] = [];
  let from = 0;
  for (const cut of cuts.concat([{ index: masked.length, 0: '' }])) {
    const at = from;
    const end = cut.index;
    from = cut.index + cut[0].length;
    const text = masked.slice(at, end);
    if (!text.trim()) continue;
    const mine = scan.targets.filter((t) => t.index >= at && t.index < end);
    const kind = buildTestKind(text);
    const head = stripWrappers(text.trim().replace(/^[({]+\s*/, ''), RUN_WRAPPER_RE);
    const word = head.split(/\s+/)[0] || '';
    const edits = mine.some((t) => t.what === 'an in-place edit' || t.what === 'an interpreter write');
    if (kind || (!edits && word && !ctx.NOT_A_RUN_RE.test(word) && !NOT_A_RUN_CMD_RE.test(head))) {
      out.push({ index: at, run: kind || scan.command.slice(at, end).trim().replace(/\s+/g, ' ').slice(0, 60) });
      continue; // a run's own redirection is its output, never an edit
    }
    for (const t of mine) {
      const mkdir = t.verb === 'mkdir';
      if ((NO_CONTENT_VERB_RE.test(t.verb) && !mkdir) || /^a git write/.test(t.what)) continue;
      const raw = scan.expandVars(t.raw);
      if (ctx.shellWrites.isVar(raw) || raw.startsWith('~')) continue;
      const base = ctx.shellWrites.anchorAt(scan.cds, t.index, root);
      if (base === null && !path.isAbsolute(raw)) continue; // relative to a cd it cannot follow
      out.push({ index: t.index, file: path.resolve(base || root, raw), make: MAKES_WHAT_RE.test(t.what),
        del: t.verb === 'rm' || /^a move OUT/.test(t.what), mkdir });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}

// The turn's source edits and runs, in order, after its last TYPED row.
export function turnWork(ctx: StopContractContext) {
  const p = ctx.payload.transcript_path;
  if (!p) return null;
  const readRows = (tail: number) => {
    const { text, start } = readTail(p, tail);
    const rows: MessageRow[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try { const o = JSON.parse(line); if (o && o.message) rows.push(o); } catch { /* the window's partial first line */ }
    }
    return { rows, partial: start > 0 };
  };
  const boundary = (rows: Row[]) => {
    for (let i = rows.length - 1; i >= 0; i -= 1) { const row = rows[i]; if (row && row.type === 'user' && !row.isCompactSummary && isTypedTurn(row)) return i; }
    return -1;
  };
  let { rows, partial } = readRows(2 * 1024 * 1024);
  let b = boundary(rows);
  if (b < 0 && partial) { ({ rows } = readRows(8 * 1024 * 1024)); b = boundary(rows); }
  const turn = rows.slice(b + 1);
  const results = new Map<string, { error: boolean, text: string }>();
  for (const o of turn) {
    const c = o.type === 'user' && Array.isArray(o.message.content) ? o.message.content : [];
    for (const blk of c) {
      if (!blk || blk.type !== 'tool_result') continue;
      const text = typeof blk.content === 'string' ? blk.content
        : Array.isArray(blk.content) ? blk.content.map((x: { text?: unknown } | null) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
      results.set(blk.tool_use_id, { error: blk.is_error === true, text });
    }
  }
  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd());
  let realRoot = root;
  try { realRoot = fs.realpathSync(root); } catch { /* compare the spelled root only */ }
  const relIn = (base: string, f: string) => { const rel = path.relative(base, f); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null; };
  const sourceEdit = (file: unknown) => {
    if (typeof file !== 'string' || !file || PROSE_FILE_RE.test(file)) return null;
    const f = path.resolve(root, file);
    for (const base of [root, realRoot]) {
      const rel = relIn(base, f);
      if (!rel) continue;
      if (rel.split(/[\\/]/)[0] === '.claude' || GIT_OWN_RE.test(rel) || relIn(path.resolve(base, ctx.docsRootEnv()), f)) return null;
      return rel;
    }
    return null;
  };
  // A red run RAN ('Exit code N'); a denial, a rejection or a timeout did not. A missing result counts
  // as a run (the transcript can lag, and the gate fails open) but never as an edit.
  const ranCode = (res: { error: boolean, text: string }) => /^\s*(?:Error:\s*)?Exit code -?\d+/i.test(res.text);
  let at = 0;
  const edits: Edit[] = []; // { at, rel, file, make, del, mkdir }, in order
  let lastRun: Run | null = null;
  let skill = false;
  const red: string[] = [];      // build / test runs of this turn that went red (the RUNNERS list's runners)
  const skipped: string[] = [];  // ... and those whose summary reports a skipped test
  let skipEdit = false; // a source edit this turn that ADDED a skip marker
  for (const o of turn) {
    const c = o.type === 'assistant' && Array.isArray(o.message.content) ? o.message.content : [];
    for (const blk of c) {
      if (!blk || blk.type !== 'tool_use') continue;
      at += 1;
      const res = results.get(blk.id);
      const input = blk.input || {};
      const name = String(blk.name);
      if (name === 'Skill') {
        if (res && !res.error && DONE_GATE_SKILL_RE.test(String(input.skill || ''))) skill = true;
      } else if (EDIT_TOOL_RE.test(name)) {
        const file = input.file_path || input.notebook_path;
        const rel = res && !res.error ? sourceEdit(file) : null;
        if (rel) edits.push({ at, rel, file: path.resolve(root, file), make: name === 'Write' });
        const multi = Array.isArray(input.edits) ? input.edits : [];
        const added = [input.new_string, input.content, ...multi.map((e: { new_string?: unknown } | null) => e && e.new_string)].filter((x) => typeof x === 'string').join('\n');
        const removed = [input.old_string, ...multi.map((e: { old_string?: unknown } | null) => e && e.old_string)].filter((x) => typeof x === 'string').join('\n');
        if (rel && SKIP_MARKER_RE.test(added) && !SKIP_MARKER_RE.test(removed)) skipEdit = true;
      } else if (NAV_EDIT_RE.test(name)) {
        const rel = res && !res.error && input.relative_path ? sourceEdit(String(input.relative_path)) : null;
        if (rel) edits.push({ at, rel, file: path.resolve(root, String(input.relative_path)) });
      } else if (DISPATCH_TOOL_RE.test(name)) {
        if (!res || !res.error) lastRun = { at, kind: `the dispatched ${input.subagent_type || 'agent'}` };
      } else if (ctx.shellWrites ? ctx.shellWrites.isShellTool(name) : SHELL_TOOL_RE.test(name)) {
        // The whole shell route (R8): Monitor runs its command under Bash's rules.
        if (res && res.error && !ranCode(res)) continue;
        const command = String(typeof input === 'string' ? input : input.command || '');
        const bt = res ? buildTestRun(command) : null;
        if (bt && res) {
          const out = res.text.slice(-4096);
          if ((res.error && ranCode(res)) || RED_SUMMARY_RE.test(out) || (/^(?:ng|nx) /.test(bt.kind) && NG_RED_RE.test(out))) red.push(bt.kind);
          if (SKIPPED_RE.test(out)) skipped.push(bt.kind);
        }
        for (const step of shellSteps(ctx, command, root)) {
          const pos = at + (step.index + 1) / (command.length + 2);
          if (step.run) lastRun = { at: pos, kind: step.run };
          else if (res && step.file !== undefined && !RUN_OUTPUT_RE.test(step.file)) {
            const rel = sourceEdit(step.file);
            if (rel) edits.push({ at: pos, rel, file: step.file, make: step.make, del: step.del, mkdir: step.mkdir });
          }
        }
      }
    }
  }
  // A removal of a path this turn made (or of one inside a directory it made) undoes that path's
  // writes: neither they nor the removal changed the tree. Any other removal is an edit.
  const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);
  const made: string[] = [];
  let kept: Edit[] = [];
  for (const e of edits) {
    if (e.del && made.some((m) => inside(e.file, m))) { kept = kept.filter((k) => !inside(k.file, e.file)); continue; }
    if (e.make || e.mkdir) made.push(e.file);
    if (!e.mkdir) kept.push(e);
  }
  const lastRunAt = lastRun ? lastRun.at : null;
  const since = lastRunAt !== null ? kept.filter((e) => e.at > lastRunAt) : kept;
  const ignored = since.length ? ignoredEdits(root, since) : new Set<Edit>();
  const left = since.filter((e) => !ignored.has(e));
  const lastEdit = left.length ? left[left.length - 1] : null;
  const first = b >= 0 ? rows[b] : null;
  return { turnKey: first ? String(first.uuid || first.timestamp || 'turn') : 'noturn', lastEdit, lastRun,
    lastKept: kept.length ? kept[kept.length - 1] : null, skill, red, skipped, skipEdit };
}

// The EXECUTION-LINE probe's read (audit 2026-10-10, T4 cross-track, 5e550006: habits-execution-strategy loaded and no
// `Execution:` line after it - the skill's own sign of a skip). Did this turn load the skill, and does any text it wrote
// after the load - prose or an ask's question - carry the line? A tail without the skill's name reads no row.
export function execLineMissed(ctx: StopContractContext) {
  const p = ctx.payload.transcript_path;
  if (!p) return null;
  const raw = readTail(p, 2 * 1024 * 1024).text;
  if (!raw.includes('habits-execution-strategy')) return null;
  const rows: MessageRow[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (o && o.message) rows.push(o); } catch { /* the window's partial first line */ }
  }
  let b = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) { const row = rows[i]; if (row && row.type === 'user' && !row.isCompactSummary && isTypedTurn(row)) { b = i; break; } }
  let loaded = false;
  let text = '';
  for (const o of rows.slice(b + 1)) {
    if (o.type !== 'assistant' || !Array.isArray(o.message.content)) continue;
    for (const blk of o.message.content) {
      if (!blk) continue;
      if (loaded && blk.type === 'text') text += `\n${blk.text || ''}`;
      if (blk.type !== 'tool_use') continue;
      const input = blk.input || {};
      if (loaded && blk.name === 'AskUserQuestion') {
        for (const q of input.questions || []) {
          text += `\n${(q && q.question) || ''}`;
          // the verdict rides the flow's MODE ask (habits-execution-strategy: 'the line rides the flow's mode ask'): an ask
          // whose options name the execution mode carries it - 2 of 2 conforming task-solve runs logged a miss for it
          // (audit 2026-10-20 C08, 5e550129, 5e550087)
          if (q && Array.isArray(q.options) && q.options.some((o: { label?: unknown } | null) => o && /\b(?:in this session|inline|through the (?:agent )?seats|dispatch(?:ed)? (?:the )?(?:agent )?seats?|subagents?|worktrees?)\b/i.test(String(o.label || '')))) text += '\nExecution: the mode ask';
        }
      }
      if (blk.name === 'Skill' && /(?:^|:)(?:alfred-)?habits-execution-strategy$/.test(String(input.skill || ''))) loaded = true;
    }
  }
  if (!loaded) return null;
  const first = b >= 0 ? rows[b] : null;
  return { missed: !/(?:^|\n|[.;!?]\s+)[^\S\n]*(?:[-*+]\s*)?\**Execution\**\s*:/i.test(text), turnKey: first ? String(first.uuid || first.timestamp || 'turn') : 'noturn' };
}

// A file the no-strategy probe counts: inside the project, outside the temp tree (the session scratchpad included), and
// not prose or the stack's own state - a plan, a doc, `.claude/` or `.alfred/` (the post-close probe's own exclusions).
export function probeSourceFile(ctx: StopContractContext, file: unknown) {
  const abs = path.resolve(String(file || ''));
  if (PROSE_FILE_RE.test(abs) || /(?:^|[\\/])(?:\.claude|\.alfred|docs|plans)[\\/]/.test(abs)) return false;
  const under = (dir: string | undefined) => { if (!dir) return false; const d = path.resolve(dir); return abs === d || abs.startsWith(d.endsWith(path.sep) ? d : d + path.sep); };
  const real = (dir: string) => { try { return fs.realpathSync(dir); } catch { return dir; } };
  const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd;
  if (root) return under(root) || under(real(root));
  const tmp = os.tmpdir();
  return !(under(tmp) || under(real(tmp)) || /^(?:\/private)?\/tmp\//.test(abs));
}

// The context at which this session last blocked an ask for carrying no fresh-session option.
// The FIRST block is what makes the choice informed; repeating it on every later ask only
// prints an error the user has already answered (reported from a real session sitting at ~203k
// per message, where every ask opened with the same red block). So the offer is re-required
// only when the context has grown by half again since the last block - 150k -> 225k -> 337k:
// still an escalation, but one that tracks the cost actually growing rather than the ask count.
export function lastBlockCtx(ctx: StopContractContext) {
  try {
    return parseInt(fs.readFileSync(blockStateFile(ctx), 'utf8'), 10) || 0;
  } catch {
    return 0;
  }
}

export function recordBlockCtx(ctx: StopContractContext, ctxTokens: number) {
  try { fs.writeFileSync(blockStateFile(ctx), String(ctxTokens)); } catch { /* never let state break the gate */ }
}

// function declarations, never consts: the Stop branch of the command file runs before this line is reached
export function cycleMarkerFile(ctx: StopContractContext) { return blockStateFile(ctx).replace(/\.blocked$/, '.cycle'); }

export function readCycleMarker(ctx: StopContractContext) { try { return fs.readFileSync(cycleMarkerFile(ctx), 'utf8').trim(); } catch { return ''; } }

function blockStateFile(ctx: StopContractContext) {
  // the engine names it (fresh-session.mts stopOfferFile), so the tick hold reads the same record
  if (typeof ctx.fresh.stopOfferFile === 'function') return ctx.fresh.stopOfferFile(ctx.payload);
  const key = String(ctx.payload.transcript_path || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-fresh-${key}.blocked`;
}

// A typed stop since the AUTO stamp (A2d): a typed prompt newer than the stamp file that stopsRun matches. The stamp's own
// start is the run's start, so a stop typed before it belongs to an earlier run, and a typed /task-solve writes a newer run
// marker (never a newer stamp, see `stampCutoffMs`) that starts the answers again. A row with no timestamp cannot be shown
// older, so it reads as current. Pure: rows are parsed objects.
function stoppedSinceStamp(ctx: StopContractContext, transcriptRows: Row[] | null | undefined, stampMtimeMs: number) {
  // newest first: a go-ahead typed after the stop lifts it, by the reader the plan approval uses
  for (const o of transcriptRows || []) {
    const text = typedText(o, ctx.harnessPrompt);
    if (text === null) continue;
    const at = Date.parse(o.timestamp ?? '');
    if (Number.isFinite(at) && at <= stampMtimeMs) continue;
    if (/^\s*Stop hook feedback:/.test(text)) continue;   // a hold's own text is the harness's, never a stop
    if (stopsRun(text)) return true;
    if (liftsStop(text)) return false;
  }
  return false;
}
// A helper that will not load lifts nothing.
function liftsStop(text: string): boolean {
  try { return (requireHere('./auto-approval.mts') as typeof import('./auto-approval.mts')).liftsStop(text); }
  catch { return false; }
}

// The reader for it: the typed rows back to the first USER row older than the stamp (a message typed mid-run never ends the
// walk). A transcript that cannot be read is no stop.
export function typedStopSinceStamp(ctx: StopContractContext, stampMtimeMs: number) {
  let seen: Row[] = [];
  try {
    const decided = walkBack(ctx, () => {
      seen = [];
      return (o) => {
        const userRow = !!o && o.type === 'user' && !!o.message && !o.isCompactSummary && !o.isSidechain && isTypedTurn(o);
        if (!userRow && typedText(o, ctx.harnessPrompt) === null) return undefined;
        seen.push(o);
        const at = Date.parse(o.timestamp ?? '');
        return userRow && Number.isFinite(at) && at <= stampMtimeMs ? stoppedSinceStamp(ctx, seen, stampMtimeMs) : undefined;
      };
    }, null);
    return decided === null ? stoppedSinceStamp(ctx, seen, stampMtimeMs) : decided;
  } catch { return false; }
}

export function stampCutoffMs(ctx: StopContractContext, stamp: NonNullable<ReturnType<Prelude['approvalStamp']>>, input: Payload | null | undefined) {
  let markerFile = null;
  try { markerFile = input ? ctx.runMarkerOf(input) : null; } catch { markerFile = null; }
  return Math.max(mtimeOf(stamp.file), mtimeOf(markerFile));
}

// True when the user typed a stop since this session's AUTO stamp: the auto-fields Stop hold reads it, so a stopped run is not held.
export function runStoppedNow(ctx: StopContractContext, input: Payload) {
  const stamp = input.agent_id ? null : ctx.stampOf(input);
  return !!stamp && typedStopSinceStamp(ctx, stampCutoffMs(ctx, stamp, input));
}

const withoutHeldClauses = (ctx: StopContractContext, description: unknown) => String(description || '').replace(ctx.AUTO_HELD_CLAUSE_RE, ' ');

// What a hold label leaves once its held clauses are cut (null where the label opens with no hold word): the text a pick is judged on.
function holdRest(label: unknown): string | null
{
    const plain = String(label || '').replace(MARK_TAIL_RE, '');
    if (!AUTO_HOLD_OPEN_RE.test(plain)) return null;
    const [first, ...later] = plain.split(AUTO_CLAUSE_SPLIT_RE);
    const heldBy = cutAtDeferral((first ?? '').replace(AUTO_HOLD_OPEN_RE, ' '));
    const holdAlone = HOLD_ALONE_RE.test(heldBy.trim());
    const kept = later.filter((clause) => !(holdAlone && !AUTO_NEXT_ACT_RE.test(clause) && AUTO_DEFERRAL_RE.test(clause)))
        .map((clause) => (AUTO_NEXT_ACT_RE.test(clause) ? clause : cutAtDeferral(clause)));
    return [heldBy, ...kept].join(', ');
}

function holdLabel(ctx: StopContractContext, label: unknown)
{
    const rest = holdRest(label);
    return rest !== null && !ctx.AUTO_OUTWARD_RE.test(rest) && !AUTO_FORWARD_ACT_RE.test(rest);
}

const LOSS_WHY = 'a loss - discarded work, a guard off or deleted data';

// A negated list stands for nothing only where no '?' follows it.
const withoutNegatedLists = (text: string): string => {
  const asked = text.lastIndexOf('?');
  return text.replace(NEGATED_ACT_LIST_RE, (list: string, at: number) => (at + list.length > asked ? ' ' : list));
};

// A plan approval's closing 'Plan: `<path>.md`' names the plan and asks for nothing, so an id that holds an outward word
// ('release-notes') parks no approval. Cut only where it is the one such span, ends the question, holds no space and gives
// a plan id; else the question as it is.
export function withoutPlanLine(question: string): string {
  const closing = /\bPlan: `([^`\s]+\.md)`\s*$/.exec(question);
  if (!closing || question.indexOf('Plan: `') !== question.lastIndexOf('Plan: `')) return question;
  try {
    const { planIdOf } = requireHere('./layout.mts') as typeof import('./layout.mts');
    return planIdOf(`plan: ${closing[1]}`) ? question.slice(0, closing.index).trimEnd() : question;
  } catch { return question; }
}

// `readQuestion` is true for a plan approval pick (D1.2): its label ('Approve - build it') names no act, but its question can ('Approve the plan and push to origin?').
function outwardAsk(ctx: StopContractContext, question: string, own: string, pickLabel: unknown = '', readQuestion = false)
{
    const keyed = (text: string) => withoutNegatedLists(text).replace(AUTO_TICKET_KEY_RE, 'ticket');
    // each alone, before the join: a list that ends the question ends it there, not against the pick's words
    const plain = `${keyed(question)} ${keyed(own)}`;
    // a series ask for N outward writes names them in the question, whatever its label says (final review 2026-11-18)
    const read = readQuestion || actsOnQuestion(pickLabel) ? plain : actsOnAsked(pickLabel, question) ? plain.replace(SEND_NAMES_RE, ' ') : keyed(own);
    if (ctx.AUTO_OUTWARD_RE.test(read) || AUTO_SERIES_RE.test(question)) return true;
    return /\buploads\b/i.test(plain) && (!AUTO_UPLOADS_LOCAL_RE.test(String(pickLabel)) || AUTO_UPLOADS_ACT_RE.test(plain)
        || AUTO_UPLOADS_MORE_RE.test(String(pickLabel)));
}

// THE DECIDE GATE (2026-12-19, D1.1): a decide ask has the run take the act itself, so before a question gets route decide the question and
// EVERY option are read as the pick is - an outward act, a billed run, text the English list cannot read, a deletion or an overwrite
// (DECIDE_HOLD_RE). Returns the park text of the first hit, or '' when the ask may be decided.
function decideGate(ctx: StopContractContext, q: { question: string, options: Array<AskOption | null> }, covers: () => boolean): string {
  const options = q.options.filter((o): o is AskOption & { label: string } => !!o && typeof o.label === 'string');
  // a decide makes no pick, so the question itself is the act it names: read it as a bare confirm's question is read ('Which package do I publish to npm?')
  if (outwardAsk(ctx, q.question, '', 'Yes')) return 'an outward pick';
  for (const o of options) {
    const holds = holdLabel(ctx, o.label) && !AUTO_FORWARD_ACT_RE.test(withoutHeldClauses(ctx, o.description));
    const own = `${o.label} ${withoutHeldClauses(ctx, o.description)}`.replace(AUTO_PICK_SCOPE_RE, ' ');
    if (!holds && outwardAsk(ctx, q.question, own, o.label)) return 'an outward pick';
  }
  if (options.some((o) => autoBilled(q.question, o))) return 'a billed run';
  if (options.some((o) => recommendsLoss(q.question, o))) return LOSS_WHY;
  if (ctx.unreadable(`${q.question} ${options.map((o) => o.label).join(' ')}`)) return 'an ask the English list cannot read';
  if (DECIDE_HOLD_RE.test(`${q.question} ${options.map((o) => `${o.label} ${String(o.description || '')}`).join(' ')}`)) return 'a deletion or an overwrite';
  // an option that is a commit or push consent is the user's word to give: the run takes it only where their typed prompt already gave it
  try { if (options.some((o) => commitConsentPick(q.question, o.label)) && !covers()) return COMMIT_CONSENT_WHY; } catch { return COMMIT_CONSENT_WHY; }   // an unread consent parks: the safe side
  return '';
}

// The commit gate's consent reader, loaded where it is used: a copy with guard-ungated-commit-receipts.mts missing then throws inside the ask's
// route, which keeps the ask with the user, and every other path of this hook runs as before (a missing helper never blocks).
const requireHere = createRequire(import.meta.url);
export const commitGateReader = (): typeof import('./guard-ungated-commit-receipts.mts') => requireHere('./guard-ungated-commit-receipts.mts');

export const COMMIT_CONSENT_WHY = 'a commit or push consent - it needs the user\'s own OK';
const GENERIC_WORDS_RE = /\b(?:go ahead|do it|approve[ds]?|yes)\b/gi;
// The same words without the g flag: `.test` on a g regex keeps lastIndex between calls.
const HAS_GENERIC_WORD_RE = new RegExp(GENERIC_WORDS_RE.source, 'i');

// A label that is a commit, push, merge, publish, release, ship or land consent: the commit gate's own reader with the generic words blanked,
// since consentIn reads 'approve', 'yes', 'do it' and 'go ahead' as consent and a plan approval or a plain confirm would park on them.
export const commitConsentLabel = (label: string): boolean =>
  commitGateReader().consentIn(label.replace(GENERIC_WORDS_RE, (m) => ' '.repeat(m.length)), 'COMMIT-GATE');

// A question that puts the commit act ahead in the passive ('It will be committed now.', 'It is ready to be committed now.'): the commit gate's reader
// finds no consent verb in 'committed', so the question is read here. Only a modal or 'ready to' before 'be' counts - 'is committed' and 'has been
// committed' describe a past act - and the park is the safe side of a doubt: it holds the pick for the user, the gate's own reader stays as it is.
const PASSIVE_COMMIT_AHEAD_RE = /\b(?:will|would|can|could|shall|should|must|may|going to|ready to|about to|to)\s+be\s+(?:committed|pushed|merged|published|released|shipped|landed)\b/i;

// The project ask of a workspace run (the quality skills): the user typed the command a moment ago. It opens nothing by itself, so
// every question of the call must be it and no more: the skill's question, then at most ' (k of n)' and the words of the script's `own:`
// line. Its options are folder names, so a label with no space is a name whatever word it is; one with a space is a name only where the
// workspace joins a folder by that path, and parks the ask where the folders cannot be read.
const OWN_FILES = String.raw`type '\.' for this folder's own files\.?`;
const COUNT = String.raw`\(\d+ of \d+\)`;
const PROJECT_ASK_RE = new RegExp(String.raw`^\s*waits for you:\s*which projects should this run on\?(?:(?:\s+${COUNT})?(?:\s+${OWN_FILES})?|\s+${OWN_FILES}\s+${COUNT})\s*$`, 'i');
// The folders a workspace joins, as quality-run.js reads them from here; none where that cannot be read, so the ask parks.
export function joinedProjects(root: string): string[] {
  try { return (requireHere('./quality-run-units.mts') as typeof import('./quality-run-units.mts')).hereOf(root).place.projects.map((p) => p.path); } catch { return []; }
}
export const isProjectAsk = (questions: unknown, joined: () => readonly string[] = () => []): boolean => Array.isArray(questions) && questions.length > 0
  && questions.every((q) => q?.multiSelect === true && typeof q.question === 'string' && PROJECT_ASK_RE.test(q.question.replace(/[\u2018\u2019]/g, "'"))
    && (Array.isArray(q.options) ? q.options : []).every((o: AskOption | null) =>
    {
      const label = String(o?.label ?? '').replace(MARK_TAIL_RE, '').trim();
      return !/\s/.test(label) || joined().includes(label.replace(/^'(.*)'$/, '$1'));
    }));

// The commit consent of one picked label, whatever its lead (D1.5). A confirm-word label ('Yes', 'Go ahead', 'Do it', 'Approve') names no act of
// its own, so the question is read with it, as outwardAsk reads it: only a commit word in the question makes it a consent. A hold-lead label is
// read in what its held clauses leave, and only where the label as written is no refusal either ('Don't commit' leaves 'commit' but refuses it).
export function commitConsentPick(rawQuestion: string, label: string): boolean {
  const plain = label.replace(MARK_TAIL_RE, '');
  // a plan, spec or design approval (D1.2) is read on its own ask: the commit words a question holds after its '?' describe the plan, not the act asked
  const asked = withoutStaleCounts(rawQuestion);
  const question = isPlanApproval(rawQuestion, plain) ? approvalClause(withoutPlanLine(asked)) : withoutNegatedLists(asked);
  const rest = holdRest(label);
  if (rest !== null) return commitConsentLabel(plain) && commitConsentLabel(rest);
  const joined = actsOnQuestion(label) || HAS_GENERIC_WORD_RE.test(plain);
  return (joined && PASSIVE_COMMIT_AHEAD_RE.test(question)) || commitConsentLabel(joined ? `${question} ${plain}` : plain);
}

// Whether a parked wait may say how a design choice is asked: every question of the ask that waits states a design or product reason, names no held
// act and no fact only the user holds, and the decide gate holds nothing in it. It changes no verdict, and a read that fails gives no hint.
export function waitHint(ctx: StopContractContext, questions: unknown[], covers: () => boolean): boolean {
  try {
    if (ctx.partOff('guard-stop-contract', 'wait-hint')) return false;
    return (questions as Array<{ question: string, options: Array<AskOption | null> } | null>).every((q) => {
      if (!q || !waitsForUser(q.question)) return true;
      const [stated = ''] = q.question.replace(WAIT_LEAD_RE, '').split(WAIT_REASON_END_RE);
      if (!WAIT_DESIGN_RE.test(stated)) return false;
      const texts = [q.question, ...q.options.flatMap((o) => (o ? [String(o.label || ''), String(o.description || '')] : []))];
      const whole = texts.join('\n');
      if (WAIT_UNDO_RE.test(whole) && WAIT_UNDO_OBJECT_RE.test(whole)) return false;
      return !texts.some((text) => WAIT_HELD_RE.test(text) || USER_FACT_RE.test(text)) && !decideGate(ctx, q, covers);
    });
  } catch { return false; }
}

// `why` is an optional out object: when the ask is not answered, `why.text` says why and `why.route` where it goes - park (the act waits
// for the user) or decide (the run takes the pick itself); a null with no route reads as park (D1.1, the route table).
export function autoAnswers(ctx: StopContractContext, questions: unknown, why: Why = {}, covers: () => boolean = () => false): Record<string, string> | null {
  const park = (text: string): null => { why.text = text; why.route = 'park'; return null; };
  if (!Array.isArray(questions) || !questions.length) return park('a question the hook cannot read');
  const answers: Record<string, string> = {};
  let decided = '';
  for (const q of questions) {
    if (!q || typeof q.question !== 'string' || !Array.isArray(q.options)) return park('a question the hook cannot read');
    const marked = q.options.filter((o: AskOption | null) => o && typeof o.label === 'string' && /\(Recommended\)/i.test(o.label));
    // a plan, spec or design approval is never parked for its wording (D1.2): auto-run approves a draft under its pass level too (plan-approval.md), so its grade,
    // a hold word in another option and a commit word after its own ask are no hold here. It is judged first; its pick still meets the outward (the whole question
    // is read), billed and unreadable checks below.
    const approves = !q.multiSelect && marked.length === 1 && isPlanApproval(q.question, marked[0].label);
    // a question that waits for the user never falls to decide: only a spec, design or plan approval is answered
    if (!approves && waitsForUser(q.question)) {
      if (waitHint(ctx, questions, covers)) why.note = WAIT_DESIGN_HINT;
      return park(`waits for you: ${q.question.replace(WAIT_LEAD_RE, '').trim()}`.slice(0, WAIT_WHY_MAX));
    }
    // a set, a grade under its pass level and a missing or doubled mark have no one pick: the run decides, once the gate finds nothing held
    const unpicked = approves ? '' : q.multiSelect ? 'a multi-select question' : gradeUnderPass(q.question) ? 'a grade under its pass level' : marked.length !== 1 ? 'no single Recommended option' : '';
    if (unpicked) {
      const held = decideGate(ctx, q, covers);
      if (held) return park(held);
      decided ||= unpicked;
      continue;
    }
    // The fresh-session hand-off is never taken: nobody is there to paste its resume block (task-solve's AUTO rule). An ask that
    // recommends it past a trigger gets the next option in the template's order, the smallest safe mode.
    const pick = AUTO_FRESH_RE.test(marked[0].label)
      ? q.options.find((o: AskOption | null) => o && typeof o.label === 'string' && o !== marked[0] && !AUTO_FRESH_RE.test(o.label)) : marked[0];
    if (!pick) {
      if (waitsForUser(q.question)) return park('no option left after the fresh-session hand-off');
      const held = decideGate(ctx, q, covers);
      if (held) return park(held);
      decided ||= 'no option left after the fresh-session hand-off';
      continue;
    }
    const holds = holdLabel(ctx, pick.label) && !AUTO_FORWARD_ACT_RE.test(withoutHeldClauses(ctx, pick.description));
    const own = `${pick.label} ${withoutHeldClauses(ctx, pick.description)}`.replace(AUTO_PICK_SCOPE_RE, ' ');
    const read = approves ? withoutPlanLine(q.question) : q.question;
    if (!holds && outwardAsk(ctx, read, own, pick.label, approves)) return park('an outward pick');
    if (autoBilled(read, pick)) return park('a billed run');
    if (recommendsLoss(read, pick)) return park(LOSS_WHY);
    // an ask the English list cannot read waits for the user: a miss could push or post for them, a wait costs one click
    if (ctx.unreadable(`${read} ${pick.label}`)) return park('an ask the English list cannot read');
    answers[q.question] = pick.label;
  }
  if (decided) { why.text = decided; why.route = 'decide'; return null; }
  return answers;
}

// THE ask-fixed ROW IS SETTLED LATER (audit 2026-10-20, the hooks track's minor list): PreToolUse hooks run in parallel, so
// a sibling gate (guard-layer-table.js) can deny the very call this hook fixed, and the row then counted a fix the user
// never saw. The row waits in `guard-stop-askfixed-<session>.jsonl` with the call's tool_use_id, and this hook's next
// AskUserQuestion or Stop writes it once the call's own tool_result is on disk (hook-prelude.mts toolResultOf) - unless that
// result is a hook's denial (the layer gate's marker, or Claude Code's 'hook error' / 'blocked' wording) or the user's No on a
// hook's `ask` (declinedHookAsk): the user never saw the question. A result not yet written waits; a pending
// row older than a day is written as it stands.
export function askFixedFile(ctx: StopContractContext) {
  return path.join(ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-stop-askfixed-${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
}

export function pendAskFixed(ctx: StopContractContext, row: Record<string, unknown>) {
  if (!ctx.payload.tool_use_id) { ledgerRow(ctx, row); return; }
  try { fs.appendFileSync(askFixedFile(ctx), `${JSON.stringify({ id: ctx.payload.tool_use_id, at: Date.now(), row })}\n`); } catch { ledgerRow(ctx, row); }
}
