// A run cut to its windows and each window graded by skill-comply's own graders. Pure.
import path from 'node:path';
import * as sc from '../skill-comply.mts';
import { LOCATORS, STATE_SOURCES, TYPED } from './constants.mts';
import { isStateStep } from './predicates.mts';
import type { Bundle, BundleState, Claim, ClaimResult, Expectation, GradedClaim, GradedStep, GradeResult, Run, RunEvent, StateRow, StateSource, StateStep, Step, Window } from './types.mts';
import { marksIn, turnWindows, windowsFor, windowsOf } from './windows.mts';
import { TEXT } from '../skill-comply/constants.mts';

// The run inside one window: its events, its marks rebased to it, the typed marks' text as its users, its last text.
export function sliceRun(run: Run, w: Window): Run {
  const events = run.events.slice(w.from, w.to);
  const marks = marksIn(run, w).map((m) => ({ ...m, at: m.at - w.from }));
  const texts = events.filter((e) => e.tool === TEXT);
  return {
    events, marks, bad: run.bad,
    users: marks.filter((m) => TYPED.has(m.kind)).map((m) => m.text),
    lastMessage: texts.length ? texts[texts.length - 1]?.input.text : '',
  };
}

// Why a step is not graded in this window, or null: `session: false` never is; `session: { said }` only where the model's
// own text in the window matches: task-solve's design steps hold for a standard run alone, so without it every correct
// trivial or small run would read as a violation.
function sessionSkip(step: Step, slice: Run): string | null {
  if (step.session === false) return 'SKIPPED - session: false';
  if (!step.session || step.session.said === undefined) return null;
  const said = slice.events.filter((e) => e.tool === TEXT).map((e) => String((e.input && e.input.text) || '')).join('\n');
  return new RegExp(step.session.said, 'm').test(said) ? null : `SKIPPED - session: the window never says /${step.session.said}/`;
}

// Every window the expectation opens, graded: [{ window, result }], a step sessionSkip names listed SKIP, never graded.
export function gradeSession(run: Run, expect: Expectation): { window: Window; result: GradeResult }[] {
  const windows = expect.window === 'turn' ? turnWindows(run) : windowsOf(run, expect.skill);
  return windows.map((window) => {
    const slice = sliceRun(run, window);
    const off = new Map(expect.steps.map((s): [string, string | null] => [s.id, sessionSkip(s, slice)]).filter(([, why]) => why));
    const result: GradeResult = sc.gradeRun({ ...expect, steps: expect.steps.filter((s) => !off.has(s.id)) }, slice);
    if (off.size) {
      const graded = new Map(result.steps.map((s: GradedStep): [string, GradedStep] => [s.id, s]));
      result.steps = expect.steps.map((s) => graded.get(s.id) || { id: s.id, verdict: 'SKIP', results: [{ name: 'session', type: 'session', skipped: true, explanation: off.get(s.id) }] });
      result.skipped += off.size;
    }
    return { window, result };
  });
}

// A bundle cut to a --from / --to span (ms, either null), so a windowed report grades the span it reports:
// the main run from its first event stamped inside to its last, the marks between them rebased, and each seat
// that made a call inside it - the analyzer's own rule for the subagents a window keeps.
export function windowBundle(bundle: Bundle, from: number | null, to: number | null): Bundle {
  if (from == null && to == null) return bundle;
  const inside = (e: RunEvent): boolean => typeof e.ts === 'number' && Number.isFinite(e.ts) && (from == null || e.ts >= from) && (to == null || e.ts <= to);
  const cut = (run: Run): Run => {
    const lo = run.events.findIndex(inside);
    if (lo < 0) return { events: [], marks: [], bad: run.bad };
    let hi = lo;
    run.events.forEach((e, i) => { if (inside(e)) hi = i; });
    const { users, lastMessage, ...slice } = sliceRun(run, { from: lo, to: hi + 1 });
    return slice;
  };
  const { main, seats = [] } = bundle.session;
  return { ...bundle, session: { ...bundle.session, main: cut(main), seats: seats.filter((st) => st.run.events.some(inside)).map((st) => ({ ...st, run: cut(st.run) })) } };
}

// What a claim's verdict stands on: the trace alone, or the data-root paths its state steps read.
export function evidenceOf(claim: Claim): string[] | 'trace' {
  const sources = [...new Set(claim.steps.filter(isStateStep).map((s) => s.source))];
  return sources.length ? sources.map((s) => STATE_SOURCES[s]) : 'trace';
}

// An x_state step in one window, in this order: N/A when it names an event the window lacks; NOT VISIBLE when the source
// is absent, no row qualifies, a `tie` finds nothing to tie to, or a `before` has no time to order by; then the order or
// the count; else PASS. `tie` keeps the rows whose `row` field is group 1 of `capture` over the opening event's `open`
// input field (a scoring run's own slug); `keeps` is how many rows the writer keeps at most, so a perEvent count past it
// asks only that many (the history keeps the last 60 rulings).
function gradeState(step: StateStep, slice: Run, state: BundleState, refs: Record<string, unknown> | undefined, need: Set<StateSource>, opening: RunEvent | null | undefined): string {
  const anchor = step.before !== undefined ? step.before : step.perEvent;
  const events: RunEvent[] = anchor !== undefined ? slice.events.filter((e) => sc.matches(e, anchor, refs)) : [];
  if (anchor !== undefined && !events.length) return 'N/A';
  const rows = state[step.source];
  if (!Array.isArray(rows)) { need.add(step.source); return 'NOT VISIBLE'; }
  let tied = null;
  if (step.tie) {
    const m = opening ? new RegExp(step.tie.capture).exec(String((opening.input || {})[step.tie.open] ?? '')) : null;
    if (!m || !m[1]) return 'NOT VISIBLE';
    tied = m[1];
  }
  const tieRow = step.tie ? step.tie.row : '';
  const q = rows.filter((r) => (tied === null || String(r[tieRow] ?? '') === tied)
    && Object.entries(step.match).every(([f, re]) => new RegExp(re).test(String(r[f] ?? ''))));
  if (!q.length) return 'NOT VISIBLE';
  if (step.before !== undefined) {
    const timed = q.filter((r): r is StateRow & { ts: number } => Number.isFinite(r.ts));
    const opened = events[0]?.ts;
    if (!timed.length || typeof opened !== 'number' || !Number.isFinite(opened)) return 'NOT VISIBLE';
    return Math.min(...timed.map((r) => r.ts)) < opened ? 'PASS' : 'FAIL';
  }
  if (step.perEvent !== undefined) return q.length >= Math.min(events.length, step.keeps || Infinity) ? 'PASS' : 'FAIL';
  return 'PASS';
}

// Each claim over a session bundle: per window its verdicts; a window counts (applied) when a step decided something,
// and reads violated on any FAIL, else not visible on any NOT VISIBLE, else held. A seat claim grades each seat's run.
export function gradeClaims(bundle: Bundle, claims: GradedClaim[]): ClaimResult[] {
  const { main, seats = [] } = bundle.session;
  const state: BundleState = bundle.state || { history: null, scoring: null, ledger: null, missing: {} };
  return claims.map((c) => {
    const seat = c.window.opens && typeof c.window.opens === 'object' ? c.window.opens.seat : undefined;
    const runs: { label: string; run: Run }[] = seat !== undefined
      ? seats.filter((s) => new RegExp(seat).test(String(s.agentType || ''))).map((s) => ({ label: `seat ${s.agentType}`, run: s.run }))
      : [{ label: 'main', run: main }];
    // a claim built by hand (not through loadClaims) may carry its graders as bare steps
    const plain = c.steps.filter((s) => s.type !== 'x_state').map((s) => (Array.isArray(s.graders) ? s : (({ id, ...g }: Step) => ({ id, graders: [{ ...g, type: String(g.type) }] }))(s)));
    const out: ClaimResult = { id: c.id, area: c.area, applied: 0, held: 0, violated: 0, notVisible: 0, partial: 0, missing: '', locators: [] };
    const need = new Set<StateSource>();
    for (const { label, run } of runs) for (const w of windowsFor(run, c.window, c.matchers)) {
      const slice = sliceRun(run, w);
      const live = plain.filter((s) => !sessionSkip(s, slice));
      const verdicts: string[] = live.length ? sc.gradeRun({ skill: c.id, matchers: c.matchers, steps: live }, slice).steps.map((s: GradedStep) => s.verdict) : [];
      const wanted = new Set<StateSource>();
      const opening = w.at !== undefined && Number.isInteger(w.at) ? run.events[w.at] : null;
      for (const s of c.steps) if (isStateStep(s)) verdicts.push(gradeState(s, slice, state, c.matchers, wanted, opening));
      if (!verdicts.some((v) => v === 'PASS' || v === 'FAIL' || v === 'NOT VISIBLE')) continue;
      out.applied++;
      if (w.partial) out.partial++;
      for (const s of wanted) need.add(s);
      if (verdicts.includes('FAIL')) {
        out.violated++;
        if (out.locators.length < LOCATORS) {
          const ts = slice.events.find((e) => Number.isFinite(e.ts))?.ts;
          out.locators.push(`${label} events ${w.from}-${Math.max(w.from, w.to - 1)}${typeof ts === 'number' && Number.isFinite(ts) ? ` (${new Date(ts).toISOString()})` : ''}`);
        }
      } else if (verdicts.includes('NOT VISIBLE')) out.notVisible++;
      else out.held++;
    }
    out.missing = [...need].map((s) => {
      const p = (state.missing && state.missing[s]) || STATE_SOURCES[s].replace('<sid>', bundle.sid || '<sid>');
      return path.isAbsolute(p) ? p : `<data root>/${p}`;
    }).join('; ');
    return out;
  });
}
