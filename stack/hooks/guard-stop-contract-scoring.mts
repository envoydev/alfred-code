// guard-stop-contract-scoring.mts - the scoring a cycle owes (mode-output-scoring).
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { Prelude, Row, ScoringState } from './guard-stop-contract-types.mts';
import { seatLive } from './guard-stop-contract-background.mts';
import { ADJUST_STACK_RE, DIAGNOSER_RE, PLAN_FILE_RE, SCORED_RE, SCORING_TRIGGERS } from './guard-stop-contract-closes-constants.mts';
import { addsVerdict } from './guard-stop-contract-closes.mts';
import { ledgerRow } from './guard-stop-contract-ledger.mts';
import { STOP_FEEDBACK_RE } from './guard-stop-contract-rows-constants.mts';
import { rowText } from './guard-stop-contract-rows.mts';
import { LOG_BACKED_RE, LOG_RELEASED_RE, LOG_ROOT_CAUSE_RE, LOG_SETTLED_RE, LOG_TARGET_RE, LOG_TIME_SLACK_MS, ROUNDS_LOG } from './guard-stop-contract-scoring-constants.mts';
import { walkBack } from './guard-stop-contract-transcript.mts';
import { typedMessage } from './guard-stop-contract-turn.mts';
import { DISPATCH_TOOL_RE } from './guard-stop-contract-work-constants.mts';
const require = createRequire(import.meta.url);

// What the cycle owes a grade for (the triggers: guard-stop-contract-closes-constants.mts SCORING_TRIGGERS), and the key of the cycle:
// `owed` null owes nothing, `unbacked` says a `Scored:` line stands with no rounds.log behind it.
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
          if (seen.seat === null && (DISPATCH_TOOL_RE.test(String(b.name))) && DIAGNOSER_RE.test(String(input.subagent_type || ''))) seen.seat = n;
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
      if (o.isCompactSummary || !typedMessage(ctx, o, row) || STOP_FEEDBACK_RE.test(text)) return undefined;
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
    try { return fs.readdirSync(path.join(base, folder)).map((slug) => path.join(base, folder, slug, ROUNDS_LOG)).filter((f) => fs.existsSync(f)); } catch { return []; }
  };
  const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const ownLogs = logs(pre.safeSession(ctx.payload.session_id));
  const triggers: Array<[keyof typeof SCORING_TRIGGERS, number]> = [];
  if (found.t1 !== null && (state.on || found.stacked)) triggers.push(['T1', found.t1]);
  if (found.t1 === null && state.on && state.outputs.includes('designer-plan') && !found.planRead && found.t2.length) {
    const released = new Set();
    for (const f of ownLogs) {
      const t = read(f);
      const target = LOG_TARGET_RE.exec(t);
      if (target && LOG_RELEASED_RE.test(t)) released.add(path.resolve(root, fwd((target[1] ?? '').trim())));
    }
    const plan = found.t2.find((w) => !released.has(w.file));
    if (plan) triggers.push(['T2', plan.n]);
  }
  // a root-cause this session already released (or kept withheld) is not owed again by a later stamp or close-out
  // write to the findings file (final review 2); a diagnoser seat's new report still is
  const causeSettled = ownLogs.some((f) => { const t = read(f); return LOG_ROOT_CAUSE_RE.test(t) && LOG_SETTLED_RE.test(t); });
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
    try { if (Number.isFinite(found.at) && fs.statSync(f).mtimeMs < found.at - LOG_TIME_SLACK_MS) return false; } catch { return false; }
    return LOG_BACKED_RE.test(read(f));
  });
  return backed ? { owed: null, cycle: found.key } : { owed: SCORING_TRIGGERS[name], cycle: found.key, unbacked: true };
}
