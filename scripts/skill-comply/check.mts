// Every problem that makes an expectation file ungradeable or stale. Pure - what the file is held against comes in as facts.
import { ENV_REFUSED, EVAL_TYPES, LEVELS, LINE_BREAKER, MATCHER_KEYS, MAX_TURNS, REF_DEPTH, REGEX_MATCHES, SKIP_TYPES, TRACES, TURN_WINDOW, X_TYPES } from './constants.mts';
import { inlineMatcher } from './matchers.mts';
import type { Expectation, ExpectationFacts, Grader, Matcher, Refs, RunSpec, Step } from './types.mts';
import { list, norm } from './values.mts';
import { STACK_KEY_PREFIX } from '../install/settings-env-constants.mts';
import { ENV_KEY } from '../install/stamp-constants.mts';

const SELECTION_KINDS = ['skills', 'rules', 'agents'] as const;

function compiles(src: string, flags: string, where: string, problems: string[]): void
{
    try { new RegExp(src, flags); }
    catch (err) { problems.push(`${where}: /${src}/ does not compile - ${err instanceof Error ? err.message : String(err)}`); }
}

function checkMatcher(spec: unknown, refs: Refs, where: string, problems: string[], depth = 0): void
{
    if (depth > REF_DEPTH) { problems.push(`${where}: matcher refs nest too deep (a cycle?)`); return; }
    if (typeof spec === 'string') return;
    if (!spec || typeof spec !== 'object') { problems.push(`${where}: a matcher is a tool name or an object`); return; }
    const m = spec as Matcher;
    if (m.ref !== undefined)
    {
        if (!refs[m.ref]) problems.push(`${where}: matcher ref '${m.ref}' is not defined`);
        else checkMatcher(refs[m.ref], refs, `${where} -> ${m.ref}`, problems, depth + 1);
        return;
    }
    for (const k of ['any', 'all'] as const)
    {
        const members = m[k];
        if (members !== undefined)
        {
            if (!Array.isArray(members) || !members.length) problems.push(`${where}: '${k}' must be a non-empty list`);
            else members.forEach((x, i) => checkMatcher(x, refs, `${where}.${k}[${i}]`, problems, depth + 1));
        }
    }
    if (m.succeeded !== undefined && typeof m.succeeded !== 'boolean') problems.push(`${where}: 'succeeded' must be true or false`);
    if (m.answered !== undefined && m.answered !== true) problems.push(`${where}: 'answered' takes only true`);
    if (m.input_match !== undefined) compiles(m.input_match, '', where, problems);
    for (const p of [...list(m.text_match), ...list(m.text_not_match), ...list(m.labels_match as string | string[] | undefined)]) compiles(p, 'm', where, problems);
    if (!MATCHER_KEYS.some((k) => m[k] !== undefined)) problems.push(`${where}: an empty matcher matches every event`);
}

function checkEnv(run: Partial<RunSpec>, where: string, problems: string[]): void
{
    if (run.env !== undefined)
    {
        if (!run.env || typeof run.env !== 'object' || Array.isArray(run.env)) problems.push(`${where}: run.env must be an object of NAME: 'value'`);
        else for (const [k, v] of Object.entries(run.env))
        {
            if (!ENV_KEY.test(k)) problems.push(`${where}: run.env key '${k}' is not an upper-case variable name`);
            else if (ENV_REFUSED.has(k) || k.startsWith(STACK_KEY_PREFIX)) problems.push(`${where}: run.env key '${k}' is refused - a login, a secret or the isolation never rides a fixture; an ALFRED_CODE_ value goes in its scaffold`);
            if (typeof v !== 'string' || LINE_BREAKER.test(v)) problems.push(`${where}: run.env value of '${k}' must be a one-line string`);
        }
    }
}

function checkRun(run: Partial<RunSpec>, facts: ExpectationFacts, where: string, problems: string[]): void
{
    if (typeof run.max_turns !== 'number' || !Number.isInteger(run.max_turns) || run.max_turns < 1 || run.max_turns > MAX_TURNS) problems.push(`${where}: run.max_turns must be an integer 1..${MAX_TURNS}`);
    if (!Array.isArray(run.allowed_tools) || !run.allowed_tools.length) problems.push(`${where}: run.allowed_tools must be a non-empty list`);
    if (run.trace !== undefined && !TRACES.includes(run.trace)) problems.push(`${where}: run.trace must be 'main' or 'seat'`);
    if (run.model !== undefined && (typeof run.model !== 'string' || !run.model.trim())) problems.push(`${where}: run.model must be a non-empty string`);
    checkEnv(run, where, problems);
    const { stacks, graph } = facts;
    if (stacks === null) problems.push(`${where}: meta/recommendations.json could not be read to check run.stacks`);
    if (!Array.isArray(run.stacks) || !run.stacks.length) problems.push(`${where}: run.stacks must name the stack an init walk would detect for the fixture`);
    else for (const stack of run.stacks) if (!stacks?.[stack]) problems.push(`${where}: run.stacks '${stack}' is not a stack in meta/recommendations.json`);
    if (!run.selection || typeof run.selection !== 'object') { problems.push(`${where}: run.selection is required (the stack-select.js input)`); return; }
    if (graph === null) { problems.push(`${where}: meta/stack-graph.json could not be read to check the selection`); return; }
    for (const kind of SELECTION_KINDS)
        for (const name of list(run.selection[kind]))
            if (!graph[kind]?.[name]) problems.push(`${where}: selection ${kind} '${name}' is not in this release`);
}

function checkGrader(g: Grader, refs: Refs, gw: string, problems: string[]): void
{
    if (!EVAL_TYPES.has(g.type) && !X_TYPES.has(g.type) && !Object.hasOwn(SKIP_TYPES, g.type)) { problems.push(`${gw}: unknown type '${g.type}'`); return; }
    if (g.type === 'tool_used' || g.type === 'x_quotes_user') checkMatcher(inlineMatcher(g), refs, gw, problems);
    if (g.type === 'tool_order') { checkMatcher(g.before, refs, `${gw}.before`, problems); checkMatcher(g.after, refs, `${gw}.after`, problems); }
    if (g.type === 'x_between')
    {
        checkMatcher(g.tool, refs, `${gw}.tool`, problems);
        if (g.after !== undefined) checkMatcher(g.after, refs, `${gw}.after`, problems);
        if (g.before !== undefined) checkMatcher(g.before, refs, `${gw}.before`, problems);
    }
    if (g.type === 'x_next_reply')
    {
        if (g.after === undefined || g.reply === undefined || g.names === undefined) problems.push(`${gw}: x_next_reply needs after, reply and names`);
        for (const k of ['after', 'reply', 'names'] as const) if (g[k] !== undefined) checkMatcher(g[k], refs, `${gw}.${k}`, problems);
    }
    if (g.type === 'x_each')
    {
        checkMatcher(g.tool, refs, `${gw}.tool`, problems);
        if (g.preceded_by === undefined && g.followed_by === undefined) problems.push(`${gw}: x_each needs preceded_by or followed_by`);
        if (g.preceded_by !== undefined) checkMatcher(g.preceded_by, refs, `${gw}.preceded_by`, problems);
        if (g.followed_by !== undefined) checkMatcher(g.followed_by, refs, `${gw}.followed_by`, problems);
    }
    if (g.type === 'x_backed')
    {
        if (g.claim === undefined || g.backing === undefined || g.per === undefined) problems.push(`${gw}: x_backed needs claim, backing and per`);
        for (const k of ['claim', 'backing', 'per'] as const) if (g[k] !== undefined) checkMatcher(g[k], refs, `${gw}.${k}`, problems);
    }
    if (g.type === 'x_quotes_user') compiles(g.capture || '', 'm', gw, problems);
    if (g.type === 'regex')
    {
        compiles(g.pattern || '', g.flags || '', gw, problems);
        if (g.match !== undefined && !REGEX_MATCHES.includes(String(g.match))) problems.push(`${gw}: match ${JSON.stringify(g.match)} is not supported offline (contains | not_contains)`);
    }
}

// `session` false: a step that cannot hold in a real session; { said }: one that holds only where the model's own text in the
// window matches (a size line), each SKIP elsewhere - read by conformance.mts alone, never by a replay's grade.
function isSessionRule(session: Step['session']): boolean
{
    if (session === undefined || session === false) return true;
    const said = session && typeof session === 'object' && Object.keys(session).join() === 'said' ? session.said : undefined;
    if (typeof said !== 'string' || said === '') return false;
    try { new RegExp(said, 'm'); }
    catch { return false; }
    return true;
}

function checkStep(step: Step, facts: ExpectationFacts, refs: Refs, at: string, problems: string[]): void
{
    if (!isSessionRule(step.session)) problems.push(`${at}: session takes false or { said: <regex> } (a step that cannot hold in a real session, or holds only where the window says it)`);
    if (!facts.sources.has(step.from)) problems.push(`${at}: from must be one of sources`);
    else
    {
        const held = facts.sources.get(step.from);
        if (typeof held === 'string' && (!step.quote || !norm(held).includes(norm(step.quote))))
            problems.push(`${at}: its quote is no longer in ${step.from} - the skill changed, re-extract this step`);
    }
    if (!Array.isArray(step.graders) || !step.graders.length) { problems.push(`${at}: graders must be a non-empty list`); return; }
    step.graders.forEach((grader, i) => checkGrader(grader, refs, `${at} grader ${i}`, problems));
}

/**
 * Lists the problems of an expectation file. The quote check is the drift gate: a step graded against a sentence the skill no
 * longer says is grading the old skill.
 * @param e - The file's data.
 * @param facts - What the file is held against: its sources' texts, the release's stacks and items, its scaffold.
 * @param where - The file's name, which opens each problem.
 * @returns One line per problem, none for a file that can be graded.
 */
export function expectationProblems(e: Expectation, facts: ExpectationFacts, where: string): string[]
{
    const problems: string[] = [];
    if (e.schema_version !== 1) problems.push(`${where}: schema_version must be 1`);
    if (typeof e.skill !== 'string' || !e.skill) problems.push(`${where}: skill is required`);
    if (!facts.sources.size) problems.push(`${where}: sources must name the files the steps were extracted from`);
    for (const [source, text] of facts.sources) if (text === null) problems.push(`${where}: source ${source} does not exist`);
    for (const l of LEVELS)
        if (!e.prompts || typeof e.prompts[l] !== 'string' || !e.prompts[l].trim()) problems.push(`${where}: prompts.${l} is required`);
    checkRun(e.run || {}, facts, where, problems);
    if (!facts.hasScaffold) problems.push(`${where}: scaffold.sh is missing beside it`);
    const refs = e.matchers || {};
    for (const [name, m] of Object.entries(refs)) checkMatcher(m, refs, `${where} matchers.${name}`, problems);
    // A session's window (conformance.mts): absent, the skill's own - its call or typed command row to its first stop.
    if (e.window !== undefined && e.window !== TURN_WINDOW) problems.push(`${where}: window takes only 'turn' (absent: the skill's own window)`);
    const steps = Array.isArray(e.steps) ? e.steps : [];
    if (!steps.length) problems.push(`${where}: steps must be a non-empty list`);
    const ids = new Set<string>();
    for (const step of steps)
    {
        const at = `${where} step ${step.id || '?'}`;
        if (!step.id || ids.has(step.id)) problems.push(`${at}: every step needs a unique id`);
        ids.add(step.id);
        checkStep(step, facts, refs, at, problems);
    }
    return problems;
}
