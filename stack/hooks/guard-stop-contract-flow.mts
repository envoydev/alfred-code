// guard-stop-contract-flow.mts - the fields and receipts a solve-task stop owes, the size of its cycle, and its progress.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { AskQ, CycleSize, FlowFacts, StrategyFacts } from './guard-stop-contract-types.mts';
import { AFTER_RESULT_RE, APPROVE_OPTION_RE, CEILINGS_FIELD_RE, FINAL_GATE_FIELD_RE, FRESH_OPTION_RE, LANES_FIELD_RE, MECHANICS_READ_RE, PASSES_FIELD_RE, PURGED_FIELD_RE, REPRO_FIELD_RE, RESULT_FIELD_RE, REVIEW_FIELD_RE, SIZE_FIELD_RE, SMALL_SIZE_RE, STOP_FIELDS, STRATEGY_FILES_MIN } from './guard-stop-contract-flow-constants.mts';

// The three stop fields a solve-task stop names: Result / Progress / Leftovers - at a line start, bold or bulleted, or
// opening a sentence inside a one-line question (audit 2026-10-10 C01, 5e550063: 5 of 5 compliant asks wrote them inline).
// Returns the names of the fields the text lacks, in order.
export function missingFields(t: string): string[] {
  const field = (name: string) => new RegExp(`(?:^|\\n|[.;!?)]\\s+|\\s[-|]\\s+)[^\\S\\n]*(?:[-*+]\\s*)?\\**${name}\\**\\s*:`, 'i');
  return STOP_FIELDS.filter((name) => !field(name).test(t));
}

// Whether a text names all three stop fields.
export function fieldsStamped(t: string) {
  return missingFields(t).length === 0;
}

// The cycle's opening fresh-session hand-off: an ask whose resume option stands first.
const opensOnHandoff = (questions: Array<AskQ | null> | null | undefined): boolean => (questions || []).some((q) => q && Array.isArray(q.options) && q.options[0]
  && FRESH_OPTION_RE.test(String(q.options[0].label || '')));

// The RECEIPTS one solve-task stop owes on top of the three fields, each the proof a step's read or purge ran (audit
// 2026-10-10, T4 cross-track: a close with no purge receipt in 5e550038, 5e550116 and 5e550033, a step-3 approval
// with no `mechanics: read` in 5e550047, a first stop with no `Size:` in 5e550043, a cross close report with no
// `ceilings:` in 5e550048). Which stop owes which is read from the transcript, never from the model's own wording:
// the FIRST stop has no answered ask since the newest flow marker; the APPROVAL offers an 'Approve' option; the CLOSE
// has no answered ask and no typed prompt since the plan's `Completed:` stamp, or prints the cross close report.
export function flowReceiptsOwed(flow: FlowFacts, text: string, questions: Array<AskQ | null> | null | undefined): string[] {
  const owed: string[] = [];
  const has = (re: RegExp) => re.test(text);
  // the cycle's opening fresh-session hand-off (its resume option first) is no stop of the flow
  const handOff = opensOnHandoff(questions);
  // a cycle's first stop: no ask answered since its marker, or - a new scope typed after a finished cycle - since that prompt
  const firstStop = (flow.flowAt >= 0 && flow.askAt < flow.flowAt) || (flow.completed !== null && flow.typedAfterAt > flow.completed && flow.askAt < flow.typedAfterAt);
  if (!flow.cross && !handOff && firstStop && !has(SIZE_FIELD_RE)) {
    owed.push('`Size: <trivial|small|standard|cross> - <the signal>` (the first stop)');
  }
  const approval = (questions || []).some((q) => q && Array.isArray(q.options) && q.options.some((o) => o && APPROVE_OPTION_RE.test(String(o.label || ''))));
  if (!flow.cross && approval && !has(MECHANICS_READ_RE)) {
    owed.push('`mechanics: read` (the step-3 approval: `references/step-mechanics.md` read before the ask)');
  }
  // the gate's audit record: an approval after this cycle's task-verify-plan run quotes its `Passes:` line (audit
  // 2026-10-20, 5e550016#3 - the approval went out with the five verdicts nowhere in it)
  if (!flow.cross && approval && flow.verifyPlanAt > flow.flowAt && !has(PASSES_FIELD_RE)) {
    owed.push('`Passes: risk <v> | scope <v> | existence <v> | edges <v> | soundness <v>` (the approval after `task-verify-plan`, its line as written)');
  }
  const solveClose = flow.completed !== null && flow.completed > flow.askAt && !flow.typedAfter;
  const crossClose = FINAL_GATE_FIELD_RE.test(text) && LANES_FIELD_RE.test(text);
  if ((solveClose || crossClose) && !has(PURGED_FIELD_RE)) owed.push('`notes purged: <names|none>` (the close)');
  if (crossClose && !has(CEILINGS_FIELD_RE)) owed.push('`ceilings: <rows filed under known ceilings, or none>` (the cross close report)');
  return owed;
}

// A SMALL solve-task run's close (its one stop, `Size: small`) whose `Result:` line carries no `review:` field - the
// receipt that `task-verify-code` ran inline before it (task-solve SKILL.md: 'a small close's `Result:` carries
// `review: <reviewer> - <its verdict>`'). Audit 2026-10-11, session 5e550007: a small run closed and handed off a product
// change with no verifier load and no review anywhere in its text. Any `Result:` line of the stop's text that names a
// review passes.
// A close that states NO size is judged on the cycle's (audit 2026-10-20 C37, 5e550010 / 5e550125: a small close with no
// `Size:` line escaped the check): the size stated earlier in the cycle, else spec-check's `size floor:` - where a
// trivial or small floor stands for the run, since a trivial run has no stop at all. Only after a source edit this
// cycle (a close follows the build) and never where the standard row's steps ran or a plan file was read or written,
// so a standard close that forgot its line draws nothing; with no stated size and no floor nothing is owed.
// Returns null, or { size, from: 'text' | 'stated' | 'size check' | 'floor' }.
export function smallCloseOwesReview(flow: FlowFacts, text: string): CycleSize | null {
  if (!flow.flow || flow.cross) return null;
  const lines = [...String(text).matchAll(RESULT_FIELD_RE)].map((m) => (m[1] ?? '').split(AFTER_RESULT_RE)[0] ?? '');
  if (!lines.length || lines.some((l) => REVIEW_FIELD_RE.test(l))) return null;
  if (SMALL_SIZE_RE.test(text)) return { size: 'small', from: 'text' };
  if (SIZE_FIELD_RE.test(text)) return null;
  const from = cycleFrom(flow);
  if (!(flow.editAt > from) || flow.standardAt > from || flow.planAt > from) return null;
  const c = cycleSize(flow);
  if (!c) return null;
  return (c.from === 'floor' ? c.size !== 'standard' : c.size === 'small') ? c : null;
}

// Where this cycle began: the newest flow marker, or the typed prompt that opened new scope after a finished cycle.
function cycleFrom(flow: FlowFacts): number {
  return Math.max(flow.flowAt, flow.completed !== null && flow.typedAfter ? flow.typedAfterAt : -1);
}

// The cycle's size: the newest one the model stated, raised by a later re-check; else spec-check's floor; else unknown.
function cycleSize(flow: FlowFacts): CycleSize | null {
  const from = cycleFrom(flow);
  const said = flow.sizeSaid && flow.sizeSaid.at > from ? flow.sizeSaid : null;
  if (flow.sizeRaisedAt > from && (!said || flow.sizeRaisedAt > said.at)) return { size: 'standard', from: 'size check' };
  if (said) return { size: said.size, from: 'stated' };
  if (flow.sizeFloor && flow.sizeFloor.at > from) return { size: flow.sizeFloor.size, from: 'floor' };
  return null;
}

// A BUG cycle's stop past design owes `Repro:` (task-solve references/full-spec.md: 'a bug's `Result:` adds `Repro:
// <the reported error matched | differs: <what it showed> | not reproduced>`'). Bug: spec-check's newest `bug:` line
// says yes, or a plan with a `## Repro` section was read or written. Past design: a standard step ran, a plan was read
// or written, or source was edited. The opening fresh hand-off is no stop. Returns the signal's name, or null.
export function reproOwed(flow: FlowFacts, text: unknown, questions: Array<AskQ | null> | null | undefined): string | null {
  if (!flow.flow || flow.cross) return null;
  const from = cycleFrom(flow);
  const spec = !!(flow.bugSaid && flow.bugSaid.at > from && flow.bugSaid.yes);
  const plan = flow.reproPlanAt > from;
  if (!spec && !plan) return null;
  if (!(flow.standardAt > from || flow.planAt > from || flow.editAt > from)) return null;
  if (opensOnHandoff(questions) || REPRO_FIELD_RE.test(String(text))) return null;
  return spec ? 'spec-check printed `bug: yes`' : 'its plan carries a `## Repro` section';
}

// The NO-STRATEGY probe (audit 2026-10-11, session 5e550015: 21 Edits over 5 files, habits-execution-strategy never
// loaded, against the always-on clause that makes its Skill call the first action of a multi-file task, before the
// first edit). Read from flowState's whole-transcript facts: the session edited 2+ files and loaded the skill never, or
// only after its first edit.
// Audit 2026-10-20 C08: 3 of 3 conforming flow runs logged it - the PLAN written at step 2 counted as the first edit
// (5e550129, 5e550097, 5e550087), a generated doc (5e550093), scratch scripts under the session scratchpad (5e550130,
// 5e550088), and a resumed step-4 session whose plan already carried its approved mode (5e550062, 5e550131). Only a
// SOURCE edit counts (probeSourceFile), and a plan read back with its `Approved:` stamp before the first one settles it.
export function strategySkippedOverFiles(f: StrategyFacts | null | undefined) {
  if (!f || f.noStrategyLogged || !Array.isArray(f.editFiles) || f.editFiles.length < STRATEGY_FILES_MIN) return null;
  if (f.strategyAt >= 0 && f.strategyAt < f.firstEditAt) return null;
  if (f.approvedReadAt >= 0 && f.approvedReadAt < f.firstEditAt) return null;
  return { loaded: f.strategyAt >= 0 ? 'after-first-edit' : 'never', files: f.editFiles.map((x: string) => x.split(/[\\/]/).pop()) };
}

// The `Progress: <n>/<m>` a close states, or null where it states none or one past its total.
export function progressOf(ctx: StopContractContext, text: unknown) {
  const m = String(text || '').match(ctx.PROGRESS_RE);
  if (!m) return null;
  const n = Number(m[1]), total = Number(m[2]);
  return total > 0 && n <= total ? { n, m: total } : null;
}
