// guard-stop-contract-steps-2.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Block, Prelude, Row, ScoringState } from './guard-stop-contract-types.mts';
import { DECISION_HANDOFF_RE, HANDBACK_RE, HARNESS_SAID_RE, INFO_PROMPT_RE, NOTHING_PENDING_RE, NO_HANDBACK_RE, OWN_MOVE_RE, PERSON_ASK_RE, READ_ONLY_TOOL_RE, REJECTED_SAID_RE, SHELL_TOOL_RE, STATE_ITEM_RE, askAnswerValues, askedQuestion, isQuestionInput, pendingItems } from './guard-stop-contract-runs.mts';
import { ADJUST_STACK_RE, DIAGNOSER_RE, FRESH_PICK_RE, PLAN_FILE_RE, RESUME_PICK_RE, SCORED_RE, SCORING_TRIGGERS, addsVerdict } from './guard-stop-contract-closes.mts';
import { ANSWER_RESULT_RE, INTERRUPT_ROW_RE, JUST_ANSWERED_CALLS, isTypedTurn, localOutput, resultText, rowText } from './guard-stop-contract-patterns.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { answersAsk, ledgerRow, seatLive, turnPrompt, readOnlyCommand } from './guard-stop-contract-steps-1.mts';
const require = createRequire(import.meta.url);

// Does one assistant row's content hold a call that is not a read? A read-only tool, a shell command that only reads and
// (bounded) an ask pass; any other tool - or a shell command not proven read-only - is work.
function rowWorks(ctx: StopContractContext, content: unknown[], bounded: boolean): boolean {
  for (const b of content as Array<Block | null>) {
    if (!b || b.type !== 'tool_use') continue;
    const name = String(b.name || '');
    if (READ_ONLY_TOOL_RE.test(name) || (bounded && name === 'AskUserQuestion')) continue;
    if ((ctx.shellWrites ? ctx.shellWrites.isShellTool(name) : SHELL_TOOL_RE.test(name)) && name !== 'Monitor' && readOnlyCommand(ctx, (b.input || {}).command)) continue;
    return true;
  }
  return false;
}

// Did a call that is not a read run after the typed prompt that flowState records at byte offset `typedAt`? Read from that
// offset to the end, so a harness row between the prompt and the close (a task notice) cannot end the turn early, as
// readOnlyTurn's walk does. On any doubt - no offset, one past the file, a row that does not parse, a span past the cap,
// a throw - it says work ran, and the hold stays.
const WORK_SPAN_MAX = 64 * 1024 * 1024;
export function workSinceTyped(ctx: StopContractContext, typedAt: number): boolean {
  try {
    const p = ctx.payload.transcript_path;
    if (!p || !(typedAt >= 0)) return true;
    const size = fs.statSync(p).size;
    if (typedAt >= size || size - typedAt > WORK_SPAN_MAX) return true;
    const buf = Buffer.alloc(size - typedAt);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, typedAt); } finally { fs.closeSync(fd); }
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      if (o && o.type === 'assistant' && Array.isArray(o.message?.content) && rowWorks(ctx, o.message.content, false)) return true;
    }
    return false;
  } catch { return true; }
}

// `fromRow` (userQuestion's, rows back from the newest): only the calls after that row count, and an ask writes nothing.
export function readOnlyTurn(ctx: StopContractContext, fromRow?: number): boolean {
  const bounded = typeof fromRow === 'number' && Number.isInteger(fromRow);
  try {
    return walkBack(ctx, () => { let n = 0; return (o) => {
      if (bounded && n++ >= fromRow) return true;
      if (!o || !o.message) return undefined;
      const c = o.message.content;
      if (o.type === 'assistant' && Array.isArray(c)) {
        return rowWorks(ctx, c, bounded) ? false : undefined;
      }
      if (o.type === 'user' && isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return true;
      return undefined;
    }; }, false) === true;
  } catch { return false; }
}

export function answersInfoRequest(ctx: StopContractContext, closeTail: string) {
  // The veto reads the model's own move or a hand-back only BESIDE a named pending item. With none named, the pending half
  // came from a hand-back phrase alone, and in a read-only answer to a question that phrase described, it asked nothing
  // ('tell me when it's done and I'll read the ticket', 'tied to your own login', 'it needs to come from you', the mandated
  // 'I commit only on your explicit word') - 5 of 20 sampled done-close blocks, each a forced re-answer (hooks review
  // 2026-10-16). A hand-back that puts a DECISION to the user still vetoes ('All done and committed. Up to you if we push
  // today.' - the prose-ask branch does not read that one).
  const items = pendingItems(closeTail);
  const scrubbed = closeTail.replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  if (!items.length && DECISION_HANDOFF_RE.test(scrubbed)) return false;
  if (items.length) {
    if (OWN_MOVE_RE.test(closeTail) || HANDBACK_RE.test(scrubbed) || PERSON_ASK_RE.test(scrubbed)) return false;
    // a pending STEP ('the next step is task 5', 'left to do') is the model's own move; only a reported state passes
    if (!items.every((m) => STATE_ITEM_RE.test(m[0]))) return false;
  }
  const prompt = turnPrompt(ctx).trim();
  return !!prompt && INFO_PROMPT_RE.test(prompt) && (askedQuestion(prompt) || readOnlyTurn(ctx));
}

export function userQuestion(ctx: StopContractContext) {
  try {
    if (ctx.partOff('guard-stop-contract', 'question')) return null;
    return walkBack(ctx, () => {
      let n = 0;
      let newer: Row | null = null;
      let typedAt: { text: string, at: number } | null = null;
      let typedCount = 0;
      const results = new Map<string, { block: Block, row: Row, at: number }>();
      return (o) => {
        const at = n++;
        const next = newer;
        newer = o;
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'user') {
          if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, { block: b, row: o, at });
          if (typedMessage(ctx, o, next) && !/^\s*Stop hook feedback:/.test(rowText(o))) {
            // a second typed message since the ask: the conversation moved on, the ask is no longer the open one
            if (++typedCount > 1) return null;
            typedAt = { text: rowText(o), at };
          }
          return undefined;
        }
        if (o.type !== 'assistant' || !Array.isArray(c)) return undefined;
        for (const b of [...c].reverse()) {
          if (!b || b.type !== 'tool_use' || b.name !== 'AskUserQuestion') continue;
          const r = results.get(b.id);
          if (!r) continue;
          const text = resultText(r.block);
          if (r.block.is_error === true && !answersAsk(ctx, r.block)) continue;   // a hook's denial, or the user's No on a hook's ask, decided nothing
          const questions = (b.input && Array.isArray(b.input.questions)) ? b.input.questions : [];
          const askText = String((questions[0] && questions[0].question) || '');
          let input = null;
          if (/\btool use was rejected\b|^\s*The user (?:declined|chose not) to answer/i.test(text)) {
            const said = ((REJECTED_SAID_RE.exec(text) || [])[1] || '').trim();
            input = typedAt ? { ...typedAt, kind: 'typed' }
              : said && !HARNESS_SAID_RE.test(said) ? { text: said, at: r.at, kind: 'rejected' } : null;
          } else {
            const labels = new Set(questions.flatMap((q: { options?: Array<{ label?: unknown } | null> } | null) => ((q && q.options) || []).map((x) => String((x && x.label) || '').trim())));
            const isLabel = (a: string) => labels.has(a.trim()) || a.split(/,\s*/).every((part) => labels.has(part.trim()));
            const free = askAnswerValues(r).find((a) => !isLabel(a));
            if (free === undefined) return null;   // an option picked: the decision is made
            // Other text that is no question (an instruction) settles the ask too: a question typed after it has no ask open
            // (final review Important 1, scenario D). After an Other QUESTION the ask is still open, and a typed one is the input.
            if (typedAt && !isQuestionInput(free)) return null;
            input = typedAt ? { ...typedAt, kind: 'typed' } : { text: free, at: r.at, kind: 'other' };
          }
          if (!input || !isQuestionInput(input.text)) return null;
          return { text: input.text.trim(), fromRow: input.at, kind: input.kind, askText };
        }
        return undefined;
      };
    }, null);
  } catch { return null; }
}

export function typedMessage(ctx: StopContractContext, o: Row, next: Row | null | undefined): boolean {
  if (!isTypedTurn(o)) return false;
  const t = rowText(o);
  if (ctx.harnessPrompt(t) || INTERRUPT_ROW_RE.test(t)) return false;
  return !(/^\s*<command-name>/.test(t) && localOutput(next));
}

// The transcript's rows, NEWEST first, from a 256KB tail widened once to 8MB when the walk has not settled. Each pass
// takes a fresh visitor from `start()`; a visitor returns undefined to keep walking and anything else to answer.
// `bad` answers for a line that does not parse; without it such a line is passed over.
export function walkBack<T>(ctx: StopContractContext, start: () => (o: Row) => T | undefined, fallback: T, bad?: (line: string) => T | undefined): T {
  const p = ctx.payload.transcript_path;
  if (!p) return fallback;
  const size = fs.statSync(p).size;
  for (const span of [256 * 1024, 8 * 1024 * 1024]) {
    const from = Math.max(0, size - span);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - from);
    try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    if (from > 0) lines.shift();   // cut mid-row
    const visit = start();
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawRow = lines[i] ?? '';
      if (!rawRow.trim()) continue;
      let o;
      try { o = JSON.parse(rawRow); } catch { const unread = bad?.(rawRow); if (unread !== undefined) return unread; continue; }
      if (!o || typeof o !== 'object') continue;
      const v = visit(o);
      if (v !== undefined) return v;
    }
    if (from === 0) break;
  }
  return fallback;
}

export function scoringOwed(ctx: StopContractContext, state: ScoringState, pre: Prelude, root: string) {
  const layout = require('./layout.mts') as typeof import('./layout.mts');
  const fwd = (p: unknown) => String(p || '').replace(/\\/g, '/');
  const own = `/state/sessions/scoring/${pre.safeSession(ctx.payload.session_id)}/`;
  const plans = path.resolve(root, layout.docsRoot(), 'work', 'plans') + path.sep;
  const diagnoses = path.resolve(root, layout.docsRoot(), 'work', 'diagnoses') + path.sep;
  const under = (p: unknown, dir: string) => path.resolve(root, fwd(p)).startsWith(dir);
  const found = walkBack(ctx, () => {
    // n counts content blocks newest first, so a smaller n is later; the close itself is n = 0
    const seen: { t1: number | null, t2: Array<{ n: number, file: string }>, t3: number | null, seat: number | null, receipt: number | null, planRead: boolean, stacked: boolean } = { t1: null, t2: [], t3: null, seat: null, receipt: null, planRead: false, stacked: false };
    let n = 0;
    let next: Row | null = null;
    return (o) => {
      const row = next;
      next = o;
      if (!o || !o.message) return undefined;
      const c = o.message.content;
      if (o.type === 'assistant' && Array.isArray(c)) {
        for (let i = c.length - 1; i >= 0; i -= 1) {
          const b = c[i];
          n += 1;
          if (!b) continue;
          if (b.type === 'text' && seen.receipt === null && SCORED_RE.test(String(b.text || ''))) seen.receipt = n;
          if (b.type !== 'tool_use') continue;
          const input = b.input || {};
          if (b.name === 'Write' && seen.t1 === null && fwd(input.file_path).includes(own) && fwd(input.file_path).endsWith('.draft.md')) seen.t1 = n;
          if (!state.on) continue;
          // a plan is `<feature>/<feature>.md` (habits-plan-writing): a flat file beside it, a progress ledger, is no plan (triage 6d)
          if (b.name === 'Write' && under(input.file_path, plans) && PLAN_FILE_RE.test(fwd(path.relative(plans, path.resolve(root, fwd(input.file_path)))))) seen.t2.push({ n, file: path.resolve(root, fwd(input.file_path)) });
          if (seen.t3 === null && ['Write', 'Edit', 'MultiEdit'].includes(b.name) && under(input.file_path, diagnoses)) {
            const pairs: Array<[unknown, unknown]> = b.name === 'Write' ? [[input.content, '']] : b.name === 'Edit' ? [[input.new_string, input.old_string]] : (Array.isArray(input.edits) ? input.edits : []).map((e: { new_string?: unknown, old_string?: unknown } | null): [unknown, unknown] => [e && e.new_string, e && e.old_string]);
            if (pairs.some(([next, prev]: [unknown, unknown]) => addsVerdict(next, prev))) seen.t3 = n;
          }
          if (seen.seat === null && (b.name === 'Agent' || b.name === 'Task') && DIAGNOSER_RE.test(String(input.subagent_type || ''))) seen.seat = n;
          if (b.name === 'Skill' && pre.producerMarks(JSON.stringify({ type: 'assistant', message: { content: [b] } }), pre.PLAN_READERS).length) seen.planRead = true;
        }
        return undefined;
      }
      if (o.type !== 'user') return undefined;
      n += 1;
      const text = rowText(o);
      // a mode command (`/alfred-code:mode:scoring off`) switches and starts nothing: no stack (spec section 4)
      const flagOnly = Boolean(ctx.modeFlagsOf(text).flagOnly);
      if (text.includes('<command-name>')) {
        const marks = pre.producerMarks(JSON.stringify(o));
        if (pre.SCORING_SKILLS.some((n) => marks.includes(n)) && !flagOnly) seen.stacked = true;
        if (marks.some((m) => pre.PLAN_READERS.includes(m))) seen.planRead = true;
      }
      if (o.isCompactSummary || !typedMessage(ctx, o, row) || /^\s*Stop hook feedback:/.test(text)) return undefined;
      // the opening row: its uuid, else its timestamp, else the row's own hash keys the cycle
      const key = o.uuid || o.timestamp || `${ctx.payload.transcript_path}#${crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex')}`;
      const stacked = !ADJUST_STACK_RE.test(text) && (seen.stacked || (!flagOnly && pre.stackNamed(text)));
      return { ...seen, open: n, at: Date.parse(o.timestamp || ''), key: String(key), stacked };
    };
  }, null);
  if (!found) {
    // only while the scoring is on: off, the backstop judges nothing whatever the transcript holds (sc-11)
    if (state.on) ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'scoring-cycle-unread', reason: 'probe: no typed prompt in the transcript - the scoring backstop judged nothing' });
    return { owed: null, cycle: null };
  }
  // the scoring's own folders: this session's, and the SELF route's (R29); a log written before the cycle opened is
  // another cycle's (2s slack for a coarse mtime)
  const base = layout.statePath(root, 'sessions', 'scoring');
  const logs = (folder: string) => {
    try { return fs.readdirSync(path.join(base, folder)).map((slug) => path.join(base, folder, slug, 'rounds.log')).filter((f) => fs.existsSync(f)); } catch { return []; }
  };
  const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const ownLogs = logs(pre.safeSession(ctx.payload.session_id));
  const triggers: Array<[keyof typeof SCORING_TRIGGERS, number]> = [];
  if (found.t1 !== null && (state.on || found.stacked)) triggers.push(['T1', found.t1]);
  if (found.t1 === null && state.on && state.outputs.includes('designer-plan') && !found.planRead && found.t2.length) {
    const released = new Set();
    for (const f of ownLogs) {
      const t = read(f);
      const target = /^target:\s*(.+)$/m.exec(t);
      if (target && /^released\b/m.test(t)) released.add(path.resolve(root, fwd((target[1] ?? '').trim())));
    }
    const plan = found.t2.find((w) => !released.has(w.file));
    if (plan) triggers.push(['T2', plan.n]);
  }
  // a root-cause this session already released (or kept withheld) is not owed again by a later stamp or close-out
  // write to the findings file (final review 2); a diagnoser seat's new report still is
  const causeSettled = ownLogs.some((f) => { const t = read(f); return /^output: root-cause$/m.test(t) && /^(?:released|final)\b/m.test(t); });
  if (found.t1 === null && state.on && state.outputs.includes('root-cause')) {
    if (found.t3 !== null && !causeSettled) triggers.push(['T3', found.t3]);
    if (found.seat !== null && !seatLive(ctx, DIAGNOSER_RE)) triggers.push(['T3', found.seat]);
  }
  if (found.stacked) triggers.push(['T4', found.open]);
  if (!triggers.length) return { owed: null, cycle: found.key };
  const [name, at] = triggers.reduce((a, b) => (b[1] < a[1] ? b : a));
  const receipt = SCORED_RE.test(typeof ctx.payload.last_assistant_message === 'string' ? ctx.payload.last_assistant_message : '') ? 0 : found.receipt;
  if (receipt === null || receipt >= at) return { owed: SCORING_TRIGGERS[name], cycle: found.key };
  let selfLogs: string[] = [];
  try { selfLogs = fs.readdirSync(base).filter((d) => /^self-/.test(d)).flatMap(logs); } catch { /* no scoring folder yet */ }
  const backed = [...ownLogs, ...selfLogs].some((f) => {
    try { if (Number.isFinite(found.at) && fs.statSync(f).mtimeMs < found.at - 2000) return false; } catch { return false; }
    // `asked` is next's own line too: a withheld output waiting on the continue ask printed its Scored line (final review 3)
    return /^(?:released|final|asked)\b/m.test(read(f));
  });
  return backed ? { owed: null, cycle: found.key } : { owed: SCORING_TRIGGERS[name], cycle: found.key, unbacked: true };
}

export function askJustAnswered(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => {
      let calls = 0;
      return (o) => {
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'assistant') {
          if (Array.isArray(c)) calls += c.filter((b) => b && b.type === 'tool_use').length;
          return calls > JUST_ANSWERED_CALLS ? false : undefined;
        }
        if (o.type !== 'user') return undefined;
        if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && answersAsk(ctx, b))) return true;
        // a Stop hook's own feedback row is the harness speaking, not the user's next turn
        if (isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return false;
        return undefined;
      };
    }, false);
  } catch {
    return false;
  }
}

// Were this turn's two newest AskUserQuestion calls both refused by a HOOK - an error result that is no answer and no
// user rejection (ANSWER_RESULT_RE), or the user's No on a hook's own `ask` (declinedHookAsk)? One refusal is a fixable ask the model resends; two mean it cannot ask, so the
// prose-ask hold lets the prose close stand (usage audit 2026-11-03 U06). Read by that hold alone.
export function askRefusedThisTurn(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => {
      const results = new Map<string, Block>();
      let refused = 0;
      return (o) => {
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'user') {
          if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, b);
          if (isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return false;
          return undefined;
        }
        if (o.type !== 'assistant' || !Array.isArray(c)) return undefined;
        for (const b of [...c].reverse()) {
          if (!b || b.type !== 'tool_use' || b.name !== 'AskUserQuestion') continue;
          const r = results.get(b.id);
          if (!r || r.is_error !== true || answersAsk(ctx, r)) return false;
          if (++refused >= 2) return true;
        }
        return undefined;
      };
    }, false);
  } catch {
    return false;
  }
}

// Did an AskUserQuestion THIS turn put the fresh-session choice, and get answered? One home, fresh-session.mts, shared
// with guard-fresh-session-start.js (audit 2026-10-08: the phase Skill call after an answered stop ask was denied with
// the same question). The stand-in of an install without the engine answers no.
export function freshAskAnsweredThisTurn(ctx: StopContractContext) {
  return typeof ctx.fresh.freshAskAnsweredThisTurn === 'function' ? ctx.fresh.freshAskAnsweredThisTurn() : false;
}

export function freshPickedThisTurn(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && FRESH_PICK_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !/^Stop hook feedback:/.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}

export function resumePickedThisTurn(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && RESUME_PICK_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !/^Stop hook feedback:/.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}

// No transcript to read this turn (none named, or gone): the transcript-backed exemptions cannot see an answer or a pick,
// so the two that have a text form - a `Deferred by you:` line, the resume hand-off - take the close at its word.
export function turnUnread(ctx: StopContractContext) {
  const p = ctx.payload.transcript_path;
  if (!p) return true;
  try { fs.statSync(p); return false; } catch { return true; }
}

export function progressOf(ctx: StopContractContext, text: unknown) {
  const m = String(text || '').match(ctx.PROGRESS_RE);
  if (!m) return null;
  const n = Number(m[1]), total = Number(m[2]);
  return total > 0 && n <= total ? { n, m: total } : null;
}
