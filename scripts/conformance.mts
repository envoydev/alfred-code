// conformance.mts - the stack's claims graded over a real session (item 7, 2026-10-25). The transcript is parsed once
// (skill-comply's parseTranscript) and cut into the windows a skill or a turn opens; each window is graded by
// skill-comply's own graders (gradeRun), so no second grading language exists. analyze-usage.js prints the result as
// its machine-written Conformance section.
import fs from 'node:fs';
import path from 'node:path';
import * as sc from './skill-comply.mts';

export interface RunEvent { tool: string; input: { skill?: unknown; text?: string } & Record<string, unknown>; ts?: number | null }
export interface Mark { at: number; kind: string; text: string; compact?: boolean }
export interface Run { events: RunEvent[]; marks: Mark[]; bad: number; users?: string[]; lastMessage?: string | undefined }
export interface Window { from: number; to: number; mark?: number; end?: number; at?: number; partial?: boolean }
type FormName = 'session' | 'turn' | 'skill' | 'event';
type Conditions = Record<string, string>;
interface Opens
{
    session?: true; turn?: true; skill?: unknown; event?: unknown; seat?: string;
    from?: unknown; lookback?: number | 'session'; first?: boolean; when?: Conditions; unless?: Conditions;
}
export interface WindowSpec { opens?: 'session' | 'turn' | Opens | undefined; closes?: string }
export interface Step
{
    id: string; type?: string; graders?: unknown[] | undefined; session?: false | { said?: string };
    from_expect?: string; step?: string; source?: StateSource; match?: Conditions;
    before?: unknown; perEvent?: unknown; keeps?: number; tie?: { row: string; open: string; capture: string };
    [grader: string]: unknown;
}
export interface GradedStep
{
    id: string; verdict: string;
    results: { name?: string; type?: string; skipped?: boolean; explanation?: string | null | undefined }[];
}
export interface GradeResult { steps: GradedStep[]; skipped: number }
interface StateStep extends Step { source: StateSource; match: Conditions }
export interface Claim
{
    id: string; area: string; claim: string; source: { file: string; marker: string };
    window: WindowSpec; steps: Step[]; matchers?: Record<string, unknown>;
}
// What a grader or the lint reads of a claim: a claim built by hand may leave the rest out.
type GradedClaim = Pick<Claim, 'id' | 'area' | 'window' | 'steps' | 'matchers'>;
type CitedClaim = Pick<Claim, 'id' | 'source'>;
export interface Expectation { steps: Step[]; matchers?: Record<string, unknown>; window?: string; skill?: unknown }
export interface StateRow { ts?: number | null | undefined; [field: string]: unknown }
export interface BundleState { history: StateRow[] | null; scoring: StateRow[] | null; ledger: StateRow[] | null; missing: Record<string, string> }
export interface Seat { agentType: string | null; run: Run }
export interface Bundle { sid?: string; dataRoot?: string | null; session: { main: Run; seats?: Seat[] }; state?: BundleState }
export interface ClaimResult
{
    id: string; area: string; applied: number; held: number; violated: number; notVisible: number; partial: number;
    missing: string; locators: string[];
}
type Bad = (why: string) => never;

const ROOT = path.join(import.meta.dirname, '..');
const CLAIMS_FILE = path.join(ROOT, 'meta', 'conformance.json');
const FIXTURES = path.join(import.meta.dirname, 'fixtures', 'conformance');
export const AREAS = ['navigation', 'scoring', 'preferences', 'awareness', 'questions', 'answers', 'flow', 'decisions'];
// Where each state source is read, data-root-relative: the claims' evidence and a not-visible row's missing path.
export const STATE_SOURCES = { history: 'state/history/<sid>.json', scoring: 'state/sessions/scoring/<sid>/', ledger: 'statistics/hook-blocks/<sid>.jsonl' };
type StateSource = keyof typeof STATE_SOURCES;
const CLOSES: Record<FormName, string[]> = { session: ['end'], turn: ['prompt'], skill: ['stop', 'prompt', 'end'], event: ['event', 'prompt', 'end'] };
const LOCATORS = 5;
const TEXT = '@text';
const TYPED = new Set(['prompt', 'command']);
const isStateStep = (s: Step): s is StateStep => s.type === 'x_state';
const esc = (s: unknown): string => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A Skill call names the skill bare or as `<plugin>:<skill>`; a typed command row spells it the same way after a `/`.
const callsSkill = (e: RunEvent, skill: unknown): boolean => { const n = String((e.input && e.input.skill) || '').replace(/^\//, ''); return n === skill || n.endsWith(`:${skill}`); };
const commandRow = (skill: unknown): RegExp => new RegExp(`^\\s*<command-name>/?(?:[\\w-]+:)?${esc(skill)}</command-name>`);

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
const formOf = (o: WindowSpec['opens'] | null): FormName => (o === 'session' || o === 'turn' ? o : !o ? 'session'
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

const marksIn = (run: Run, w: Window): Mark[] => {
  const first = w.mark !== undefined && Number.isInteger(w.mark) && w.mark >= 0 ? w.mark : run.marks.findIndex((m) => m.at >= w.from);
  const end = w.end !== undefined && Number.isInteger(w.end) ? w.end : run.marks.length;
  // a mark read after the last event belongs to a window that runs to the end
  return first < 0 ? [] : run.marks.slice(first, end).filter((m) => m.at >= w.from && (m.at < w.to || (m.at === w.to && w.to === run.events.length)));
};
const finish = (run: Run, w: Window): Window => ({ ...w, partial: marksIn(run, w).some((m) => m.compact) });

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
// own text in the window matches (final review 2026-10-25 I1: task-solve's design steps hold for a standard run alone, so
// every correct trivial or small run read as a violation).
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

// A bundle cut to a --from / --to span (ms, either null), so a windowed report grades the span it reports (final review
// 2026-10-25): the main run from its first event stamped inside to its last, the marks between them rebased, and each seat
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

// --- the session bundle: the transcript, its seats and the state the claims read ------------------------------------

const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const toMs = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(n) ? n : null; };

// One session as a run leaves it: `<sid>.jsonl`, its seats under `<sid>/subagents/`, and the data root's state - each
// source null (with the path it was looked for at in `missing`) when absent or unreadable, else its rows.
export interface LoadedBundle extends Bundle { sid: string; session: { main: Run; seats: Seat[] }; state: BundleState }
export function loadBundle(transcript: string, { dataRoot, hookBlocks }: { dataRoot?: string | null; hookBlocks?: string } = {}): LoadedBundle {
  const file = path.resolve(transcript);
  const dir = path.dirname(file);
  const sid = path.basename(file).replace(/\.jsonl$/, '');
  const main: Run = sc.parseTranscript(fs.readFileSync(file, 'utf8'));
  // A bundle keeps the seats beside the transcript, as analyze-usage's analyzeSubagents already reads them.
  const seatDir = isDir(path.join(dir, sid, 'subagents')) ? path.join(dir, sid, 'subagents') : path.join(dir, 'subagents');
  const seats = (isDir(seatDir) ? fs.readdirSync(seatDir) : []).filter((n) => /^agent-.+\.jsonl$/.test(n)).sort().map((n) => {
    let agentType: string | null = null;
    try { agentType = JSON.parse(fs.readFileSync(path.join(seatDir, n.replace(/\.jsonl$/, '.meta.json')), 'utf8')).agentType || null; } catch { /* no meta: an unnamed seat */ }
    return { agentType, run: sc.parseTranscript(fs.readFileSync(path.join(seatDir, n), 'utf8'), { sidechain: true }) };
  });
  const root = dataRoot !== undefined ? (dataRoot ? path.resolve(dataRoot) : null) : (isDir(path.join(dir, 'data')) ? path.join(dir, 'data') : null);
  const rel = (src: StateSource): string => STATE_SOURCES[src].replace('<sid>', sid);
  const at = (src: StateSource): string | null => (root ? path.join(root, ...rel(src).split('/').filter(Boolean)) : null);
  const missing: Record<string, string> = {};
  const absent = (src: StateSource, why = ''): null => { missing[src] = `${src === 'ledger' && hookBlocks ? path.resolve(hookBlocks) : rel(src)}${why}`; return null; };

  const history: StateRow[] | null = (() => {
    const p = at('history');
    if (!p || !isFile(p)) return absent('history');
    let rec: { rulings?: unknown } | null | undefined;
    try { rec = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return absent('history', ' (unreadable)'); }
    if (!rec || !Array.isArray(rec.rulings)) return absent('history');   // an older writer kept no rulings
    return rec.rulings.filter((r) => r && typeof r === 'object').map((r) => ({ ts: toMs(r.ts), question: r.question, answer: r.answer }));
  })();
  const scoring: StateRow[] | null = (() => {
    const p = at('scoring');
    if (!p || !isDir(p)) return absent('scoring');
    const rows: StateRow[] = [];
    for (const slug of fs.readdirSync(p).sort()) {
      const log = path.join(p, slug, 'rounds.log');
      if (!isFile(log)) continue;
      const ts = fs.statSync(log).mtimeMs;
      for (const line of fs.readFileSync(log, 'utf8').split('\n')) if (line.trim()) rows.push({ slug, line: line.trim(), ts });
    }
    return rows;
  })();
  const ledger: StateRow[] | null = (() => {
    // A --hook-blocks folder names the ledger as the analyzer's readBlockLedger does: a bundle keeps it beside the
    // transcript as hook-blocks-<sid>.jsonl, the docs root as <sid>.jsonl - which in a bundle is the transcript itself.
    const p = hookBlocks
      ? (isDir(hookBlocks) ? [`hook-blocks-${sid}.jsonl`, `${sid}.jsonl`].map((n) => path.resolve(hookBlocks, n)).find((f) => isFile(f) && f !== file) : path.resolve(hookBlocks))
      : at('ledger');
    if (!p || !isFile(p)) return absent('ledger');
    const rows: StateRow[] = [];
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); if (r && typeof r === 'object') rows.push({ ...r, ts: toMs(r.ts) }); } catch { /* a cut line */ }
    }
    return rows;
  })();
  return { sid, dataRoot: root, session: { main, seats }, state: { history, scoring, ledger, missing } };
}

// --- the claims ------------------------------------------------------------------------------------------------------

const compilesOr = (src: string, flags: string, bad: Bad, where: string): void => { try { new RegExp(src, flags); } catch (err) { bad(`${where}: /${src}/ does not compile - ${err instanceof Error ? err.message : String(err)}`); } };

function checkWindow(w: WindowSpec, bad: Bad): void {
  if (!w || typeof w !== 'object') bad('window must be { opens, closes? }');
  const o = w.opens;
  if (o !== 'session' && o !== 'turn' && (!o || typeof o !== 'object')) bad("window.opens is 'session', 'turn' or { session | turn | skill | event | seat, ... }");
  if (o && typeof o === 'object') {
    const forms = (['session', 'turn', 'skill', 'event'] as const).filter((k) => o[k] !== undefined);
    if (forms.length > 1) bad(`window.opens takes one of session, turn, skill or event, not ${forms.join(' and ')}`);
    if (!forms.length && o.seat === undefined) bad('window.opens names a session, a turn, a skill, an event or a seat');
    for (const k of ['session', 'turn'] as const) if (o[k] !== undefined && o[k] !== true) bad(`window.opens.${k} takes only true`);
    if (o.seat !== undefined) compilesOr(o.seat, '', bad, 'window.opens.seat');
    for (const k of ['from', 'lookback', 'first'] as const) if (o[k] !== undefined && o.event === undefined) bad(`window.opens.${k} needs an event`);
    if (o.lookback !== undefined && o.lookback !== 'session' && !(Number.isInteger(o.lookback) && o.lookback >= 0)) bad("window.opens.lookback is a count of tool calls or 'session'");
    if (o.from !== undefined && o.lookback !== undefined) bad('window.opens takes a from anchor or a lookback, not both');
    for (const c of ['when', 'unless'] as const) {
      const cond = o[c];
      if (cond === undefined) continue;
      if (!cond || typeof cond !== 'object' || !Object.keys(cond).length) bad(`window.opens.${c} is { typed?, context? }`);
      for (const [k, re] of Object.entries(cond)) {
        if (k !== 'typed' && k !== 'context') bad(`window.opens.${c} reads 'typed' or 'context', not '${k}'`);
        compilesOr(re, 'im', bad, `window.opens.${c}.${k}`);
      }
    }
  }
  if (w.closes !== undefined && !CLOSES[formOf(o)].includes(w.closes)) bad(`window.closes '${w.closes}' does not fit this window (${CLOSES[formOf(o)].join(' | ')})`);
}

// A claim step is one skill-comply grader with an id, a step of an expectation file by reference (`from_expect`, so its
// graders keep one home), or an `x_state` step; each becomes { id, graders } or stays x_state.
function normalizeStep(s: Step, matchers: Record<string, unknown>, bad: Bad): Step {
  if (!s || typeof s !== 'object' || !s.id) bad('every step needs an id');
  if (s.from_expect !== undefined) {
    let exp: Expectation;
    try { exp = sc.loadExpectation(s.from_expect).data; } catch (err) { bad(`step ${s.id}: ${err instanceof Error ? err.message : String(err)}`); }
    const want = s.step || s.id;
    const st = (exp.steps || []).find((x) => x.id === want);
    if (!st) bad(`step ${s.id}: '${want}' is not a step of ${s.from_expect}'s expect.json`);
    for (const [k, m] of Object.entries(exp.matchers || {})) {
      if (matchers[k] !== undefined && JSON.stringify(matchers[k]) !== JSON.stringify(m)) bad(`step ${s.id}: matcher '${k}' of ${s.from_expect} clashes with another of the same name`);
      matchers[k] = m;
    }
    return { id: s.id, graders: st.graders, ...(st.session !== undefined ? { session: st.session } : {}) };
  }
  if (s.type === 'x_state') {
    if (s.source === undefined || !Object.hasOwn(STATE_SOURCES, s.source)) bad(`step ${s.id}: unknown x_state source '${s.source}' (${Object.keys(STATE_SOURCES).join(' | ')})`);
    if (!s.match || typeof s.match !== 'object' || !Object.keys(s.match).length) bad(`step ${s.id}: x_state needs a match`);
    for (const [f, re] of Object.entries(s.match)) compilesOr(re, '', bad, `step ${s.id} match.${f}`);
    if (s.before !== undefined && s.perEvent !== undefined) bad(`step ${s.id}: x_state takes before or perEvent, not both`);
    if (s.keeps !== undefined && (s.perEvent === undefined || !Number.isInteger(s.keeps) || s.keeps < 1)) bad(`step ${s.id}: keeps is a positive count beside a perEvent`);
    if (s.tie !== undefined) {
      const t = s.tie;
      if (!t || typeof t !== 'object' || typeof t.row !== 'string' || typeof t.open !== 'string' || typeof t.capture !== 'string') bad(`step ${s.id}: tie is { row, open, capture }`);
      compilesOr(t.capture, '', bad, `step ${s.id} tie.capture`);
      if (!/\((?!\?)/.test(t.capture)) bad(`step ${s.id}: tie.capture needs a group to tie by`);
    }
    return s;
  }
  if (s.type === undefined || (!sc.EVAL_TYPES.has(s.type) && !sc.X_TYPES.has(s.type) && !(sc.SKIP_TYPES as Record<string, unknown>)[s.type])) bad(`step ${s.id}: unknown step type '${s.type}'`);
  const { id, ...grader } = s;
  return { id, graders: [grader] };
}

// meta/conformance.json's claims, each checked and its steps resolved; throws naming the claim on the first fault.
export function loadClaims(file = CLAIMS_FILE): Claim[] {
  const doc: { matchers?: Record<string, unknown>; claims?: Claim[] } | null = JSON.parse(fs.readFileSync(file, 'utf8'));
  const shared = (doc && doc.matchers) || {};
  const ids = new Set<string>();
  return ((doc && doc.claims) || []).map((c, i) => {
    const bad: Bad = (why) => { throw new Error(`${path.relative(ROOT, file)} claim ${(c && c.id) || `#${i + 1}`}: ${why}`); };
    if (!c || typeof c !== 'object') bad('a claim is an object');
    for (const k of ['id', 'area', 'claim', 'source', 'window', 'steps'] as const) if (c[k] === undefined || c[k] === '') bad(`'${k}' is missing`);
    if (ids.has(c.id)) bad('the id is taken');
    ids.add(c.id);
    if (!AREAS.includes(c.area)) bad(`unknown area '${c.area}' (${AREAS.join(', ')})`);
    if (!c.source || typeof c.source.file !== 'string' || typeof c.source.marker !== 'string' || !c.source.marker) bad('source is { file, marker }');
    checkWindow(c.window, bad);
    if (!Array.isArray(c.steps) || !c.steps.length) bad('steps must be a non-empty list');
    const matchers: Record<string, unknown> = { ...shared };
    const steps = c.steps.map((s) => normalizeStep(s, matchers, bad));
    if (steps.some((s) => s.tie !== undefined) && formOf(c.window.opens) !== 'event') bad('a tie reads the opening event, so the window opens on an event');
    return { ...c, matchers, steps };
  });
}

// What a claim's verdict stands on: the trace alone, or the data-root paths its state steps read.
export function evidenceOf(claim: Claim): string[] | 'trace' {
  const sources = [...new Set(claim.steps.filter(isStateStep).map((s) => s.source))];
  return sources.length ? sources.map((s) => STATE_SOURCES[s]) : 'trace';
}

// An x_state step in one window, in this order: N/A when it names an event the window lacks; NOT VISIBLE when the source
// is absent, no row qualifies, a `tie` finds nothing to tie to, or a `before` has no time to order by; then the order or
// the count; else PASS. `tie` keeps the rows whose `row` field is group 1 of `capture` over the opening event's `open`
// input field (S1: a scoring run's own slug, final review M8); `keeps` is how many rows the writer keeps at most, so a
// perEvent count past it asks only that many (D2: the history keeps the last 60 rulings).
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
    const plain = c.steps.filter((s) => s.type !== 'x_state').map((s) => (Array.isArray(s.graders) ? s : (({ id, ...g }: Step) => ({ id, graders: [g] }))(s)));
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

// A claim's fixture bundles, scripts/fixtures/conformance/<id>/<case>/s.jsonl: held, violated, and unseen for a state claim.
export function claimFixtures(id: string): Record<string, Bundle> {
  const out: Record<string, Bundle> = {};
  for (const k of ['held', 'violated', 'unseen']) {
    const f = path.join(FIXTURES, id, k, 's.jsonl');
    if (isFile(f)) out[k] = loadBundle(f);
  }
  return out;
}

// Lint check 68: a claim cites the line that states its behaviour, so that line leaving its file sends the claim to review.
export function lintConformance(claims: CitedClaim[]): string[] {
  return claims.flatMap((c) => {
    let text: string;
    try { text = fs.readFileSync(path.join(ROOT, c.source.file), 'utf8'); }
    catch { return [`meta/conformance.json claim ${c.id}: its source ${c.source.file} does not exist (check 68)`]; }
    return text.includes(c.source.marker) ? [] : [`meta/conformance.json claim ${c.id}: its marker is no longer in ${c.source.file} - the behaviour it cites changed, so review the claim (check 68)`];
  });
}

