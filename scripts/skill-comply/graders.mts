import { canonical, list, norm, parseTranscript, strings, TEXT } from './transcript.mts';
import type { ArmGrades, CompareRow, Comparison, EventInput, GradeInput, GradeResult, GradedRun, Grader, GraderResult, Matcher, Outcome, RepGrade, RepRow, Refs, RunInput, Verdict } from './types.mts';

export const SKIP_TYPES: Record<string, string> = { llm: 'needs a model judge - out of scope offline', baseline: 'needs a model judge - out of scope offline', file_exists: 'needs the run\'s created-files list, which a transcript does not carry' };

// --- matchers and graders -------------------------------------------------------------------------

function resolve(spec: unknown, refs: Refs | undefined): Matcher
{
    if (typeof spec === 'string') return { tool: spec };
    const m = (spec || {}) as Matcher;
    if (spec && m.ref !== undefined)
    {
        if (!refs || !refs[m.ref]) throw new Error(`matcher ref '${m.ref}' is not defined in the file's matchers`);
        return resolve(refs[m.ref], refs);
    }
    return m;
}

// The option labels of an AskUserQuestion call, from `questions` as an array or as the JSON string a stream-json run carries.
function askLabels(input: Record<string, unknown>): string[]
{
    let q: unknown = input.questions;
    if (typeof q === 'string')
    {
        try { q = JSON.parse(q); }
        catch { return []; }
    }
    if (!Array.isArray(q)) return [];
    return q.flatMap((x: unknown) => ((x as { options?: unknown })?.options instanceof Array ? ((x as { options: unknown[] }).options) : []))
        .map((o) => (typeof o === 'string' ? o : typeof (o as { label?: unknown })?.label === 'string' ? (o as { label: string }).label : '')).filter(Boolean);
}

export function matches(ev: EventInput, raw: unknown, refs?: Refs): boolean
{
    const m = resolve(raw, refs);
    if (m.succeeded === true && ev.failed) return false;
    if (m.answered === true && ev.timedOut) return false;
    if (Array.isArray(m.any)) return m.any.some((x) => matches(ev, x, refs));
    if (Array.isArray(m.all)) return m.all.every((x) => matches(ev, x, refs));
    if (m.tool !== undefined && canonical(ev.tool) !== canonical(m.tool)) return false;
    if (m.input_match !== undefined && !new RegExp(m.input_match).test(String(ev.inputText))) return false;
    const text = strings(m.field !== undefined ? ev.input[m.field] : ev.input).join('\n');
    for (const p of list(m.text_match)) if (!new RegExp(p, 'm').test(text)) return false;
    for (const p of list(m.text_not_match)) if (new RegExp(p, 'm').test(text)) return false;
    if (m.labels_match !== undefined)
    {
        const labels = askLabels(ev.input).join('\n');
        for (const p of list(m.labels_match as string | string[])) if (!new RegExp(p, 'm').test(labels)) return false;
    }
    return true;
}

function label(raw: unknown, refs: Refs | undefined): string
{
    const m = resolve(raw, refs);
    const own = raw && typeof raw === 'object' ? (raw as Matcher) : undefined;
    if (own && own.ref !== undefined) return own.ref;
    if (Array.isArray(m.any)) return `any(${m.any.map((x) => label(x, refs)).join(' | ')})`;
    if (Array.isArray(m.all)) return `all(${m.all.map((x) => label(x, refs)).join(' & ')})`;
    const pat = m.input_match ?? list(m.text_match)[0];
    return `${m.tool || '*'}${pat !== undefined ? ` /${pat}/` : ''}`;
}

const firstIndex = (events: EventInput[], m: unknown, refs: Refs | undefined): number => events.findIndex((e) => matches(e, m, refs));
function lastIndex(events: EventInput[], m: unknown, refs: Refs | undefined): number
{
    for (let i = events.length - 1; i >= 0; i--)
    {
        const e = events[i];
        if (e !== undefined && matches(e, m, refs)) return i;
    }
    return -1;
}

// The inline matcher of a tool_used / x_quotes_user grader: the eval shape (`tool`, `input_match`)
// plus this script's own fields, or a `match` holding any matcher.
export function inlineMatcher(g: Grader): unknown
{
    if (g.match !== undefined) return g.match;
    const m: Matcher = {};
    for (const k of ['tool', 'input_match', 'field', 'text_match', 'text_not_match', 'labels_match', 'any', 'all', 'ref', 'succeeded', 'answered']) if (g[k] !== undefined) m[k] = g[k];
    return m;
}

function renderTrace(run: GradedRun): string
{
    return run.events.map((e) => (e.tool === TEXT ? `${TEXT} ${e.input.text}` : `${e.tool} ${e.inputText}`)).join('\n');
}

const pass = (ok: boolean, explanation: string): Outcome => ({ passed: ok, explanation });
const skip = (explanation: string): Outcome => ({ skipped: true, explanation });

function runGrader(g: Grader, run: GradedRun, refs: Refs): Outcome
{
    const ev = run.events;
    switch (g.type)
    {
        case 'tool_used':
        {
            const m = inlineMatcher(g);
            const n = ev.filter((e) => matches(e, m, refs)).length;
            const min = g.min ?? 1;
            const max = g.max ?? Infinity;
            return pass(n >= min && n <= max, `${label(m, refs)} called ${n}x (expected ${min}..${max === Infinity ? 'inf' : max})`);
        }
        case 'tool_order':
        {
            const b = firstIndex(ev, g.before, refs);
            const a = firstIndex(ev, g.after, refs);
            if (a === -1 && g.after_optional) return pass(true, `'after' ${label(g.after, refs)} never called - nothing to order`);
            if (b === -1) return pass(false, `'before' ${label(g.before, refs)} never called`);
            if (a === -1) return pass(false, `'after' ${label(g.after, refs)} never called`);
            return pass(b < a, `${label(g.before, refs)}@${b} ${b < a ? 'precedes' : 'does NOT precede'} ${label(g.after, refs)}@${a}`);
        }
        case 'x_between':
        {
            let lo = -1;
            if (g.after !== undefined)
            {
                lo = lastIndex(ev, g.after, refs);
                if (lo === -1 && !g.after_optional) return pass(false, `'after' ${label(g.after, refs)} never called`);
            }
            let hi = ev.length;
            if (g.before !== undefined)
            {
                hi = firstIndex(ev, g.before, refs);
                if (hi === -1) return pass(false, `'before' ${label(g.before, refs)} never called`);
            }
            const at = ev.map((e, i) => (matches(e, g.tool, refs) ? i : -1)).filter((i) => i !== -1);
            const hit = at.find((i) => i > lo && i < hi);
            const window = `after @${lo}, before @${hi === ev.length ? 'end' : hi}`;
            return hit !== undefined
                ? pass(true, `${label(g.tool, refs)}@${hit} lies ${window}`)
                : pass(false, `no ${label(g.tool, refs)} ${window} (called at ${at.length ? at.map((i) => `@${i}`).join(', ') : 'nowhere'})`);
        }
        case 'x_next_reply':
        {
            // The first `after` event is the point a step is taken; the first `reply` event past it is the reply that must
            // name it. A `names` event at or before that reply passes (named at once, or in that reply). A later one is late.
            const a = firstIndex(ev, g.after, refs);
            if (a === -1) return pass(false, `'after' ${label(g.after, refs)} never called - the run did not reach the step`);
            const next = ev.findIndex((e, i) => i > a && matches(e, g.reply, refs));
            if (next === -1) return pass(false, `no ${label(g.reply, refs)} reply after ${label(g.after, refs)}@${a}`);
            const named = ev.findIndex((e, i) => i <= next && matches(e, g.names, refs));
            return named !== -1
                ? pass(true, `${label(g.names, refs)}@${named} is at or before the next reply @${next} (after @${a})`)
                : pass(false, `the next reply @${next} after ${label(g.after, refs)}@${a} does not name it (${label(g.names, refs)} ${firstIndex(ev, g.names, refs) === -1 ? 'never appears' : `first at @${firstIndex(ev, g.names, refs)}`})`);
        }
        case 'x_each':
        {
            const at = ev.map((e, i) => (!e.failed && matches(e, g.tool, refs) ? i : -1)).filter((i) => i !== -1);
            if (!at.length) return pass(false, `${label(g.tool, refs)} never called`);
            const has = (m: unknown, lo: number, hi: number): boolean => ev.some((e, i) => i > lo && i < hi && matches(e, m, refs));
            const bad: string[] = [];
            at.forEach((p, k) =>
            {
                const lo = k === 0 ? -1 : at[k - 1] ?? -1;
                const hi = k === at.length - 1 ? ev.length : at[k + 1] ?? ev.length;
                if (g.preceded_by !== undefined && !has(g.preceded_by, lo, p)) bad.push(`@${p} has no ${label(g.preceded_by, refs)} since the one before`);
                if (g.followed_by !== undefined && !has(g.followed_by, p, hi)) bad.push(`@${p} has no ${label(g.followed_by, refs)} before the next`);
            });
            return bad.length
                ? pass(false, bad.join('; '))
                : pass(true, `each of ${at.length} ${label(g.tool, refs)} call(s) has its own ${[g.preceded_by, g.followed_by].filter((m) => m !== undefined).map((m) => label(m, refs)).join(' and ')}`);
        }
        case 'x_backed':
        {
            const count = (m: unknown): number => ev.filter((e) => matches(e, m, refs)).length;
            const claim = count(g.claim);
            const backing = count(g.backing);
            const per = count(g.per);
            const counts = `claim ${claim}, backing ${backing}, per ${per}`;
            if (!claim) return pass(true, `no ${label(g.claim, refs)} - nothing to back (${counts})`);
            const need = Math.max(1, per);
            return pass(backing >= need, `${counts} - ${backing >= need ? 'one backing per unit' : `${need} backing run(s) needed`}`);
        }
        case 'x_quotes_user':
        {
            const m = inlineMatcher(g);
            const hit = ev.find((e) => matches(e, m, refs));
            if (!hit) return pass(false, `${label(m, refs)} never called`);
            const got = new RegExp(g.capture ?? '', 'm').exec(strings(g.field !== undefined ? hit.input[g.field] : hit.input).join('\n'));
            if (!got || !got[1] || !norm(got[1])) return pass(false, `the call holds no /${g.capture}/ with a non-empty group 1`);
            const quoted = norm(got[1]);
            const found = run.users.some((u) => norm(u).includes(quoted));
            return pass(found, found ? `'${quoted}' is the user's own words` : `'${quoted}' appears in no user turn - a paraphrase, not a quote`);
        }
        case 'regex':
        {
            const target = g.target ?? 'last_message';
            if (!['last_message', 'trace', 'context'].includes(target)) return skip(`regex target ${JSON.stringify(target)} needs the run's working tree`);
            const text = target === 'trace' ? renderTrace(run)
                : target === 'context' ? (run.marks || []).filter((m) => m.kind === 'attachment').map((m) => m.text).join('\n') : run.lastMessage;
            const hit = new RegExp(g.pattern ?? '', g.flags || '').test(text);
            const want = (g.match ?? 'contains') === 'contains';
            return pass(hit === want, `/${g.pattern}/ ${hit ? 'found' : 'not found'} in ${target}`);
        }
        default:
            if (Object.hasOwn(SKIP_TYPES, g.type)) return skip(`${g.type}: ${SKIP_TYPES[g.type]}`);
            return pass(false, `unknown grader type '${g.type}'`);
    }
}

export function grade(expect: GradeInput, transcriptText: string, opts: { level?: string | undefined } = {}): GradeResult
{
    return gradeRun(expect, parseTranscript(transcriptText, { seat: Boolean(expect.run && expect.run.trace === 'seat') }), opts);
}

// The grading half over a run already parsed - a whole transcript, or one window of a session
// (conformance.mts); the level's prompt joins a copy of its users, never the run it was handed.
export function gradeRun(expect: GradeInput, input: RunInput, { level }: { level?: string | undefined } = {}): GradeResult
{
    const parsed: GradedRun = { ...input, users: input.users ?? [], lastMessage: input.lastMessage ?? '' };
    const run = level && expect.prompts && typeof expect.prompts[level] === 'string' ? { ...parsed, users: [...parsed.users, expect.prompts[level]] } : parsed;
    const refs = expect.matchers || {};
    const steps = expect.steps.map((s) =>
    {
        const results: GraderResult[] = (s.graders ?? []).map((g): GraderResult =>
        {
            let r: Outcome;
            try { r = runGrader(g, run, refs); }
            catch (err) { r = pass(false, `grader threw: ${(err as Error).message}`); }
            return { name: g.name || g.type, type: g.type, ...r };
        });
        const graded = results.filter((r) => !r.skipped);
        const verdict: Verdict = graded.length === 0 ? 'SKIP' : graded.every((r) => r.passed) ? 'PASS' : 'FAIL';
        return { id: s.id, verdict, results };
    });
    const graded = steps.filter((s) => s.verdict !== 'SKIP');
    return {
        skill: expect.skill,
        level: level || null,
        events: run.events.length,
        unreadable: run.bad,
        passed: graded.filter((s) => s.verdict === 'PASS').length,
        graded: graded.length,
        skipped: steps.length - graded.length,
        steps,
    };
}

// The A/B ship rule over two arms' grades, keyed '<skill>/<level>' (null = no usable transcript).
// `stepIds` names each skill's steps, so a level NEITHER arm ran still reports every step NOT RUN.
export function compareArms(before: ArmGrades, after: ArmGrades, stepIds: Record<string, string[]> = {}): Comparison
{
    const rows: CompareRow[] = [];
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])])
    {
        const [skill = '', level = ''] = key.split('/');
        const b = before[key] || null;
        const a = after[key] || null;
        const arm = a || b;
        const ids = arm ? arm.steps.map((s) => s.id) : (stepIds[skill] || []);
        for (const step of ids)
        {
            const vb = b ? b.steps.find((s) => s.id === step)?.verdict ?? '-' : '-';
            const va = a ? a.steps.find((s) => s.id === step)?.verdict ?? '-' : '-';
            let outcome: string;
            if (!b || !a || vb === '-' || va === '-') outcome = 'NOT RUN';
            else if (vb === 'SKIP' || va === 'SKIP') outcome = 'NOT GRADED';
            else if (vb === 'PASS' && va === 'FAIL') outcome = 'WORSE';
            else if (vb === 'FAIL' && va === 'PASS') outcome = 'better';
            else if (vb === 'FAIL') outcome = 'INCONCLUSIVE';
            else outcome = 'same';
            rows.push({ skill, level, step, before: vb, after: va, outcome });
        }
    }
    const count = (o: string): number => rows.filter((r) => r.outcome === o).length;
    const worse = count('WORSE');
    const inconclusive = count('INCONCLUSIVE');
    const notRun = count('NOT RUN');
    const notGraded = count('NOT GRADED');
    const verdict = worse ? 'NOT MET' : inconclusive || notRun || notGraded || !rows.length ? 'NOT PROVEN' : 'HOLDS';
    return { rows, worse, inconclusive, notRun, notGraded, verdict };
}

// The ship rule over REPS: each arm a list of grades (one per run, null for a run with no transcript), pooled
// per step id as '<passes>/<graded>' (SKIP left out of graded). FAILURES decide, never passes, so an arm short
// of a run (an infra NOT RUN, a cut, a stop) cannot make a gap by itself. WORSE when the after arm fails `gap`
// or more runs than the before arm; a gap of 1 is noise. `planned` (the runs each arm should have) marks a
// step SHORT - NOT PROVEN - when an arm graded fewer than `planned - 1`.
export function compareReps(before: readonly (RepGrade | null)[] | undefined, after: readonly (RepGrade | null)[] | undefined, { gap = 2, planned }: { gap?: number; planned?: number } = {}): { rows: RepRow[]; verdict: string }
{
    const sides = [before, after].map((grades) => (Array.isArray(grades) ? grades : []).filter((g): g is RepGrade => Boolean(g)));
    const ids = [...new Set(sides.flatMap((grades) => grades.flatMap((g) => (g.steps || []).map((s) => s.id))))];
    const pool = (grades: RepGrade[], id: string): { runs: number; n: number; passes: number; failures: number } =>
    {
        const verdicts = grades.map((g) => (g.steps || []).find((s) => s.id === id)).filter((s): s is { id: string; verdict: string } => Boolean(s)).map((s) => s.verdict);
        const graded = verdicts.filter((v) => v === 'PASS' || v === 'FAIL');
        const passes = graded.filter((v) => v === 'PASS').length;
        return { runs: verdicts.length, n: graded.length, passes, failures: graded.length - passes };
    };
    const shown = (p: { runs: number; passes: number; n: number }): string => (p.runs ? `${p.passes}/${p.n}` : '-');
    const rows = ids.map((step): RepRow =>
    {
        const b = pool(sides[0] ?? [], step);
        const a = pool(sides[1] ?? [], step);
        let outcome: string;
        if (!b.runs || !a.runs) outcome = 'NOT RUN';
        else if (!b.n || !a.n) outcome = 'NOT GRADED';
        else if (!b.passes && !a.passes) outcome = 'INCONCLUSIVE';
        else if (a.failures - b.failures >= gap) outcome = 'WORSE';
        else if (planned !== undefined && (b.n < planned - 1 || a.n < planned - 1)) outcome = 'SHORT';
        else if (b.failures - a.failures >= gap) outcome = 'better';
        else outcome = 'same';
        return { step, before: shown(b), after: shown(a), outcome };
    });
    const has = (o: string): boolean => rows.some((r) => r.outcome === o);
    const verdict = has('WORSE') ? 'NOT MET'
        : !rows.length || ['INCONCLUSIVE', 'NOT RUN', 'NOT GRADED', 'SHORT'].some(has) ? 'NOT PROVEN' : 'HOLDS';
    return { rows, verdict };
}

export function formatCompare(c: Comparison): string
{
    const out = c.rows.map((r) => `  ${r.skill} ${r.level} ${r.step}: before ${r.before}, after ${r.after} -> ${r.outcome}`);
    out.push(`ship rule: ${c.verdict} - ${c.worse} worse, ${c.inconclusive} inconclusive, ${c.notRun} not run, ${c.notGraded} not graded`);
    return out.join('\n');
}

export function formatGrade(r: GradeResult): string
{
    const out = [`skill-comply: ${r.skill}${r.level ? ` (level ${r.level})` : ''} - ${r.passed} of ${r.graded} graded steps followed${r.skipped ? `, ${r.skipped} skipped offline` : ''}`];
    const width = Math.max(...r.steps.map((s) => s.id.length));
    for (const s of r.steps)
    {
        const why = s.results.filter((x) => (s.verdict === 'PASS' ? x.passed : s.verdict === 'SKIP' ? x.skipped : !x.passed && !x.skipped));
        out.push(`  ${s.verdict.padEnd(4)}  ${s.id.padEnd(width)}  ${why.map((x) => x.explanation).join('; ')}`);
    }
    out.push(`trace: ${r.events} event(s), ${r.unreadable} unreadable line(s)`);
    return out.join('\n');
}
