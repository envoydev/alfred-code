import fs from 'node:fs';
import path from 'node:path';
import { SKIP_TYPES, inlineMatcher } from './graders.mts';
import { list, norm } from './transcript.mts';
import type { Expectation, LoadedExpectation, Matcher, Refs, RunSpec } from './types.mts';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const EXPECT_DIR = path.join(ROOT, 'meta', 'skill-comply');
export const LEVELS = ['explicit', 'plain', 'adverse'];
export const EVAL_TYPES = new Set(['tool_used', 'tool_order', 'regex']);
export const X_TYPES = new Set(['x_between', 'x_quotes_user', 'x_each', 'x_backed', 'x_next_reply']);
export const SECRETS = ['SENTRY_SLUG', 'SENTRY_ACCESS_TOKEN', 'CONTEXT7_API_KEY'];
// A fixture's run.env never carries a login, an API key or the isolation the plan sets itself.
export const ENV_REFUSED = new Set([...SECRETS, 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'HOME', 'CLAUDE_CONFIG_DIR', 'PATH', 'TMPDIR']);

// --- expectation files ----------------------------------------------------------------------------

export function loadExpectation(nameOrPath: string): LoadedExpectation
{
    const file = /\.json$/.test(nameOrPath) ? path.resolve(nameOrPath) : path.join(EXPECT_DIR, nameOrPath, 'expect.json');
    if (!fs.existsSync(file)) throw new Error(`no expectation file at ${file}`);
    let data: Expectation;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { throw new Error(`${file}: not valid JSON - ${(err as Error).message}`); }
    return { file, dir: path.dirname(file), data };
}

export function listSkills(): string[]
{
    if (!fs.existsSync(EXPECT_DIR)) return [];
    return fs.readdirSync(EXPECT_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(EXPECT_DIR, d.name, 'expect.json')))
        .map((d) => d.name).sort();
}

function compiles(src: string, flags: string, where: string, problems: string[]): void
{
    try { new RegExp(src, flags); }
    catch (err) { problems.push(`${where}: /${src}/ does not compile - ${(err as Error).message}`); }
}

function checkMatcher(spec: unknown, refs: Refs, where: string, problems: string[], depth = 0): void
{
    if (depth > 8) { problems.push(`${where}: matcher refs nest too deep (a cycle?)`); return; }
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
    const keys = ['tool', 'input_match', 'field', 'text_match', 'text_not_match', 'labels_match', 'any', 'all'];
    if (!keys.some((k) => m[k] !== undefined)) problems.push(`${where}: an empty matcher matches every event`);
}

// Every problem that makes a file ungradeable or stale. The quote check is the drift gate: a step
// graded against a sentence the skill no longer says is grading the old skill.
export function checkExpectation(exp: LoadedExpectation): string[]
{
    const { data: e, dir } = exp;
    const problems: string[] = [];
    const where = path.relative(ROOT, exp.file);
    if (e.schema_version !== 1) problems.push(`${where}: schema_version must be 1`);
    if (typeof e.skill !== 'string' || !e.skill) problems.push(`${where}: skill is required`);
    const sources = Array.isArray(e.sources) ? e.sources : [];
    if (!sources.length) problems.push(`${where}: sources must name the files the steps were extracted from`);
    const text: Record<string, string> = {};
    for (const s of sources)
    {
        const f = path.join(ROOT, s);
        if (!fs.existsSync(f)) problems.push(`${where}: source ${s} does not exist`);
        else text[s] = norm(fs.readFileSync(f, 'utf8'));
    }
    for (const l of LEVELS)
        if (!e.prompts || typeof e.prompts[l] !== 'string' || !e.prompts[l].trim()) problems.push(`${where}: prompts.${l} is required`);
    const run: Partial<RunSpec> = e.run || {};
    if (typeof run.max_turns !== 'number' || !Number.isInteger(run.max_turns) || run.max_turns < 1 || run.max_turns > 200) problems.push(`${where}: run.max_turns must be an integer 1..200`);
    if (!Array.isArray(run.allowed_tools) || !run.allowed_tools.length) problems.push(`${where}: run.allowed_tools must be a non-empty list`);
    if (run.trace !== undefined && !['main', 'seat'].includes(run.trace)) problems.push(`${where}: run.trace must be 'main' or 'seat'`);
    if (run.model !== undefined && (typeof run.model !== 'string' || !run.model.trim())) problems.push(`${where}: run.model must be a non-empty string`);
    if (run.env !== undefined)
    {
        if (!run.env || typeof run.env !== 'object' || Array.isArray(run.env)) problems.push(`${where}: run.env must be an object of NAME: 'value'`);
        else for (const [k, v] of Object.entries(run.env))
        {
            if (!/^[A-Z][A-Z0-9_]*$/.test(k)) problems.push(`${where}: run.env key '${k}' is not an upper-case variable name`);
            else if (ENV_REFUSED.has(k) || k.startsWith('ALFRED_CODE_')) problems.push(`${where}: run.env key '${k}' is refused - a login, a secret or the isolation never rides a fixture; an ALFRED_CODE_ value goes in its scaffold`);
            if (typeof v !== 'string' || /[\n\r\0]/.test(v)) problems.push(`${where}: run.env value of '${k}' must be a one-line string`);
        }
    }
    let recs: { stacks?: Record<string, unknown> } = {};
    try { recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')); }
    catch { problems.push(`${where}: meta/recommendations.json could not be read to check run.stacks`); }
    if (!Array.isArray(run.stacks) || !run.stacks.length) problems.push(`${where}: run.stacks must name the stack an init walk would detect for the fixture`);
    else for (const s of run.stacks) if (!(recs.stacks && recs.stacks[s])) problems.push(`${where}: run.stacks '${s}' is not a stack in meta/recommendations.json`);
    if (!run.selection || typeof run.selection !== 'object') problems.push(`${where}: run.selection is required (the stack-select.js input)`);
    else
    {
        let graph: Record<string, Record<string, unknown>> | null = null;
        try { graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8')); }
        catch { problems.push(`${where}: meta/stack-graph.json could not be read to check the selection`); }
        for (const [cat, key] of [['skills', 'skills'], ['rules', 'rules'], ['agents', 'agents']] as const)
            for (const n of list<string>(run.selection[cat]))
                if (graph && !(graph[key] && graph[key][n])) problems.push(`${where}: selection ${cat} '${n}' is not in this release`);
    }
    if (!fs.existsSync(path.join(dir, 'scaffold.sh'))) problems.push(`${where}: scaffold.sh is missing beside it`);
    const refs = e.matchers || {};
    for (const [name, m] of Object.entries(refs)) checkMatcher(m, refs, `${where} matchers.${name}`, problems);
    // A session's window (conformance.mts): absent, the skill's own - its call or typed command row to its first stop.
    if (e.window !== undefined && e.window !== 'turn') problems.push(`${where}: window takes only 'turn' (absent: the skill's own window)`);
    const steps = Array.isArray(e.steps) ? e.steps : [];
    if (!steps.length) problems.push(`${where}: steps must be a non-empty list`);
    const ids = new Set<string>();
    for (const s of steps)
    {
        const at = `${where} step ${s.id || '?'}`;
        if (!s.id || ids.has(s.id)) problems.push(`${at}: every step needs a unique id`);
        ids.add(s.id);
        // false: a step that cannot hold in a real session; { said }: one that holds only where the model's own text in the
        // window matches (a size line), each SKIP elsewhere - read by conformance.mts alone, never by a replay's grade
        if (s.session !== undefined && s.session !== false)
        {
            const said = s.session && typeof s.session === 'object' && Object.keys(s.session).join() === 'said' ? s.session.said : undefined;
            let compiles = typeof said === 'string' && said !== '';
            if (typeof said === 'string' && compiles) try { new RegExp(said, 'm'); } catch { compiles = false; }
            if (!compiles) problems.push(`${at}: session takes false or { said: <regex> } (a step that cannot hold in a real session, or holds only where the window says it)`);
        }
        if (!sources.includes(s.from)) problems.push(`${at}: from must be one of sources`);
        else
        {
            const held = text[s.from];
            if (held !== undefined && (!s.quote || !held.includes(norm(s.quote))))
                problems.push(`${at}: its quote is no longer in ${s.from} - the skill changed, re-extract this step`);
        }
        if (!Array.isArray(s.graders) || !s.graders.length) { problems.push(`${at}: graders must be a non-empty list`); continue; }
        s.graders.forEach((g, i) =>
        {
            const gw = `${at} grader ${i}`;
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
                if (g.match !== 'contains' && g.match !== 'not_contains' && g.match !== undefined) problems.push(`${gw}: match ${JSON.stringify(g.match)} is not supported offline (contains | not_contains)`);
            }
        });
    }
    return problems;
}

