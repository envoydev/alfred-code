// The windows a skill or a turn opens in a run.
import * as sc from '../skill-comply.mts';
import type { Mark } from '../skill-comply.mts';
import { TYPED } from './constants.mts';
import { callsSkill, commandRow } from './predicates.mts';
import type { Run, Window, Opens, Conditions, WindowSpec, FormName } from './types.mts';
import { TEXT } from '../skill-comply/constants.mts';

// The windows a skill opens, each { from, to, mark, end, partial }: at its Skill call (`from` the call's index - a mark
// at that index was read BEFORE the call, the prompt that asked for it) or at its typed command row (`from` the mark's
// `at`), to the skill's FIRST STOP - after the first AskUserQuestion at or past `from`, or at the next typed prompt or
// command, whichever comes first (`to` exclusive). `mark` / `end` bound the marks inside; a window opening inside an
// earlier one is part of it; `partial` when a compaction summary falls inside. A claim may close it at the next typed
// turn instead (`prompt`) or at the run's end (`end`). `skill` is one name or a list (a renamed skill opens on either).
export function windowsOf(run: Run, skill: unknown, closes = 'stop'): Window[] {
  const names: unknown[] = Array.isArray(skill) ? skill : [skill];
  const opens: { from: number; mark: number }[] = [];
  run.events.forEach((e, i) => { if (e.tool === 'Skill' && names.some((s) => callsSkill(e, s))) opens.push({ from: i, mark: -1 }); });
  const named = names.map(commandRow);
  run.marks.forEach((m, k) => { if (m.kind === 'command' && named.some((r) => r.test(m.text))) opens.push({ from: m.at, mark: k }); });
  opens.sort((a, b) => a.from - b.from);
  const out: Window[] = [];
  for (const o of opens) {
    const last = out[out.length - 1];
    if (last && o.from < last.to) continue;
    const after = o.mark >= 0 ? o.mark + 1 : run.marks.findIndex((m) => m.at > o.from);
    const k = closes === 'end' || after < 0 ? -1 : run.marks.findIndex((m, j) => j >= after && TYPED.has(m.kind));
    let to = k >= 0 ? run.marks[k]?.at ?? run.events.length : run.events.length;
    const ask = closes === 'stop' ? run.events.findIndex((e, i) => i >= o.from && i < to && e.tool === 'AskUserQuestion') : -1;
    if (ask >= 0) to = ask + 1;
    out.push(finish(run, { from: o.from, to, mark: o.mark, end: k >= 0 ? k : run.marks.length }));
  }
  return out;
}

// The tool calls a lookback counts: `n` of them before the event (text blocks not counted), or the whole run before it.
function lookbackFrom(run: Run, at: number, lookback: number | 'session' | undefined): number {
  if (lookback === 'session') return 0;
  let from = at;
  for (let i = at - 1, n = 0; i >= 0 && n < (lookback || 0); i--) if (run.events[i]?.tool !== TEXT) { n++; from = i; }
  return from;
}

// One window per event the claim opens on (or the first): from its lookback, or from the latest `from` anchor before it,
// to the event itself (`event`), the next typed turn (`prompt`) or the run's end (`end`). Event windows may overlap - each
// event is graded on its own span.
function eventWindows(run: Run, o: Opens, closes: string, refs: Record<string, unknown>): Window[] {
  const hit = (m: unknown): number[] => run.events.map((e, i) => (sc.matches(e, m, refs) ? i : -1)).filter((i) => i >= 0);
  const events = hit(o.event);
  let spans: { at: number; from: number }[];
  if (o.from !== undefined) {
    const byEvent = new Map<number, number>();
    for (const a of hit(o.from)) { const e = events.find((i) => i > a); if (e !== undefined) byEvent.set(e, a); }
    spans = [...byEvent].sort((x, y) => x[0] - y[0]).map(([at, from]) => ({ at, from }));
  } else spans = events.map((at) => ({ at, from: lookbackFrom(run, at, o.lookback) }));
  if (o.first) spans = spans.slice(0, 1);
  return spans.map(({ at, from }) => {
    const k = closes === 'prompt' ? run.marks.findIndex((m) => m.at > at && TYPED.has(m.kind)) : -1;
    const to = closes === 'event' ? at + 1 : k >= 0 ? run.marks[k]?.at ?? run.events.length : run.events.length;
    return finish(run, { from, to, at, end: k >= 0 ? k : run.marks.length });
  });
}

// A window's own text, for a claim's `when` / `unless`: its typed turns (`typed`) or the harness text it was given
// (`context`), each a regex over the marks inside, case-blind.
const markText = (run: Run, w: Window, kind: string): string => marksIn(run, w).filter((m) => (kind === 'typed' ? TYPED.has(m.kind) : m.kind === 'attachment')).map((m) => m.text).join('\n');
const condHolds = (run: Run, w: Window, cond: Conditions, k: string): boolean => new RegExp(cond[k] ?? '', 'im').test(markText(run, w, k));

// The windows a claim's `window` opens in one run: the whole run, each turn, a skill's run, or each event it names -
// kept where every `when` matches and no `unless` does. `seat` picks the runs (gradeClaims); here it is the run's own.
export function windowsFor(run: Run, window: WindowSpec, refs: Record<string, unknown> = {}): Window[] {
  const o = window.opens;
  const opens: Opens = o !== null && typeof o === 'object' ? o : {};
  const form = formOf(o);
  const out = form === 'session' ? [finish(run, { from: 0, to: run.events.length, mark: -1, end: run.marks.length })]
    : form === 'turn' ? turnWindows(run)
      : form === 'skill' ? windowsOf(run, opens.skill, window.closes || 'stop')
        : eventWindows(run, opens, window.closes || 'event', refs);
  const when = opens.when || {};
  const unless = opens.unless || {};
  return out.filter((w) => Object.keys(when).every((k) => condHolds(run, w, when, k)) && !Object.keys(unless).some((k) => condHolds(run, w, unless, k)));
}
// `opens` is 'session' / 'turn', or an object: { session: true } / { turn: true } to carry a when / unless, a skill, an
// event, or a seat alone (that seat's whole run).
export const formOf = (o: WindowSpec['opens'] | null): FormName => (o === 'session' || o === 'turn' ? o : !o ? 'session'
  : o.skill !== undefined ? 'skill' : o.event !== undefined ? 'event' : o.turn === true ? 'turn' : 'session');

// One window per typed prompt, to the next typed prompt or command: the per-turn claims (answer-budget, background-wait).
export function turnWindows(run: Run): Window[] {
  const out: Window[] = [];
  run.marks.forEach((m, k) => {
    if (m.kind !== 'prompt') return;
    const n = run.marks.findIndex((x, j) => j > k && TYPED.has(x.kind));
    out.push(finish(run, { from: m.at, to: n >= 0 ? run.marks[n]?.at ?? run.events.length : run.events.length, mark: k, end: n >= 0 ? n : run.marks.length }));
  });
  return out;
}

export const marksIn = (run: Run, w: Window): Mark[] => {
  const first = w.mark !== undefined && Number.isInteger(w.mark) && w.mark >= 0 ? w.mark : run.marks.findIndex((m) => m.at >= w.from);
  const end = w.end !== undefined && Number.isInteger(w.end) ? w.end : run.marks.length;
  // a mark read after the last event belongs to a window that runs to the end
  return first < 0 ? [] : run.marks.slice(first, end).filter((m) => m.at >= w.from && (m.at < w.to || (m.at === w.to && w.to === run.events.length)));
};
const finish = (run: Run, w: Window): Window => ({ ...w, partial: marksIn(run, w).some((m) => m.compact) });
