// The graders of an expectation file over one run. Pure.
import { REGEX_TARGETS, SKIP_TYPES, TEXT } from './constants.mts';
import { firstIndex, inlineMatcher, label, lastIndex, matches } from './matchers.mts';
import { parseTranscript } from './transcript.mts';
import type { GradeInput, GradeResult, GradedRun, Grader, GraderResult, Outcome, Refs, RunInput, Verdict } from './types.mts';
import { norm, strings } from './values.mts';

type GraderRule = (g: Grader, run: GradedRun, refs: Refs) => Outcome;

function renderTrace(run: GradedRun): string
{
    return run.events.map((e) => (e.tool === TEXT ? `${TEXT} ${e.input.text}` : `${e.tool} ${e.inputText}`)).join('\n');
}

const pass = (ok: boolean, explanation: string): Outcome => ({ passed: ok, explanation });
const skip = (explanation: string): Outcome => ({ skipped: true, explanation });

const toolUsed: GraderRule = (g, { events: ev }, refs) =>
{
    const m = inlineMatcher(g);
    const n = ev.filter((e) => matches(e, m, refs)).length;
    const min = g.min ?? 1;
    const max = g.max ?? Infinity;
    return pass(n >= min && n <= max, `${label(m, refs)} called ${n}x (expected ${min}..${max === Infinity ? 'inf' : max})`);
};

const toolOrder: GraderRule = (g, { events: ev }, refs) =>
{
    const b = firstIndex(ev, g.before, refs);
    const a = firstIndex(ev, g.after, refs);
    if (a === -1 && g.after_optional) return pass(true, `'after' ${label(g.after, refs)} never called - nothing to order`);
    if (b === -1) return pass(false, `'before' ${label(g.before, refs)} never called`);
    if (a === -1) return pass(false, `'after' ${label(g.after, refs)} never called`);
    return pass(b < a, `${label(g.before, refs)}@${b} ${b < a ? 'precedes' : 'does NOT precede'} ${label(g.after, refs)}@${a}`);
};

const between: GraderRule = (g, { events: ev }, refs) =>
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
};

const nextReply: GraderRule = (g, { events: ev }, refs) =>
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
};

const each: GraderRule = (g, { events: ev }, refs) =>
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
};

const backed: GraderRule = (g, { events: ev }, refs) =>
{
    const count = (m: unknown): number => ev.filter((e) => matches(e, m, refs)).length;
    const claim = count(g.claim);
    const backing = count(g.backing);
    const per = count(g.per);
    const counts = `claim ${claim}, backing ${backing}, per ${per}`;
    if (!claim) return pass(true, `no ${label(g.claim, refs)} - nothing to back (${counts})`);
    const need = Math.max(1, per);
    return pass(backing >= need, `${counts} - ${backing >= need ? 'one backing per unit' : `${need} backing run(s) needed`}`);
};

const quotesUser: GraderRule = (g, { events: ev, users }, refs) =>
{
    const m = inlineMatcher(g);
    const hit = ev.find((e) => matches(e, m, refs));
    if (!hit) return pass(false, `${label(m, refs)} never called`);
    const got = new RegExp(g.capture ?? '', 'm').exec(strings(g.field !== undefined ? hit.input[g.field] : hit.input).join('\n'));
    if (!got || !got[1] || !norm(got[1])) return pass(false, `the call holds no /${g.capture}/ with a non-empty group 1`);
    const quoted = norm(got[1]);
    const found = users.some((u) => norm(u).includes(quoted));
    return pass(found, found ? `'${quoted}' is the user's own words` : `'${quoted}' appears in no user turn - a paraphrase, not a quote`);
};

const pattern: GraderRule = (g, run) =>
{
    const target = g.target ?? 'last_message';
    if (!REGEX_TARGETS.includes(target)) return skip(`regex target ${JSON.stringify(target)} needs the run's working tree`);
    const text = target === 'trace' ? renderTrace(run)
        : target === 'context' ? (run.marks || []).filter((m) => m.kind === 'attachment').map((m) => m.text).join('\n') : run.lastMessage;
    const hit = new RegExp(g.pattern ?? '', g.flags || '').test(text);
    const want = (g.match ?? 'contains') === 'contains';
    return pass(hit === want, `/${g.pattern}/ ${hit ? 'found' : 'not found'} in ${target}`);
};

const RULES: Readonly<Record<string, GraderRule>> = {
    tool_used: toolUsed,
    tool_order: toolOrder,
    x_between: between,
    x_next_reply: nextReply,
    x_each: each,
    x_backed: backed,
    x_quotes_user: quotesUser,
    regex: pattern,
};

function outcomeOf(g: Grader, run: GradedRun, refs: Refs): Outcome
{
    const rule = Object.hasOwn(RULES, g.type) ? RULES[g.type] : undefined;
    if (rule) return rule(g, run, refs);
    return Object.hasOwn(SKIP_TYPES, g.type) ? skip(`${g.type}: ${SKIP_TYPES[g.type]}`) : pass(false, `unknown grader type '${g.type}'`);
}

/**
 * Grades a transcript against an expectation file.
 * @param expect - The file's steps, matchers and prompts.
 * @param transcriptText - The transcript.
 * @param opts - `level`: the prompt level the run was given, whose text counts as the user's own words.
 * @returns A verdict per step: SKIP where no grader of it can run offline.
 */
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
            try { r = outcomeOf(g, run, refs); }
            catch (err) { r = pass(false, `grader threw: ${err instanceof Error ? err.message : String(err)}`); }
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
