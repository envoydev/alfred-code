// The claims of meta/conformance.json, checked and their steps resolved.
import * as sc from '../skill-comply.mts';
import { AREAS, CLOSES, STATE_SOURCES } from './constants.mts';
import type { Bad, Claim, ClaimsFile, Expectation, Step, WindowSpec } from './types.mts';
import { formOf } from './windows.mts';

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
  if (s.type === undefined || (!sc.EVAL_TYPES.has(s.type) && !sc.X_TYPES.has(s.type) && !Object.hasOwn(sc.SKIP_TYPES, s.type))) bad(`step ${s.id}: unknown step type '${s.type}'`);
  const { id, ...grader } = s;
  return { id, graders: [{ ...grader, type: String(s.type) }] };
}

// meta/conformance.json's claims, each checked and its steps resolved; `name` is the file as a fault names it. Throws naming the claim on the first fault.
export function resolveClaims(doc: ClaimsFile | null, name: string): Claim[] {
  const shared = (doc && doc.matchers) || {};
  const ids = new Set<string>();
  return ((doc && doc.claims) || []).map((c, i) => {
    const bad: Bad = (why) => { throw new Error(`${name} claim ${(c && c.id) || `#${i + 1}`}: ${why}`); };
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
