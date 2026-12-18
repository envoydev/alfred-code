// The seed-closure readers and the workflow, agent, skill and reference checks.
import fs from 'fs';
import * as yaml from 'js-yaml';
import path from 'path';
import { COMMONJS_MARKER } from '../install/copy.mts';
import { headingHash, headingOf, pastHeadings } from '../install/skill-headings.mts';
import { loadIntent as loadSeatRows, navigationGrants, navigationTools, REGISTERED_SERVER } from '../seat-tools.mts';
import { type Seed, type Recommendations, type SeedGraph, type ClosureKind, type Closure, type FsLike, ROOT, TOOL_NAMES } from './constants.mts';
import { errorMessage, isObject } from './checks-1.mts';

// The skills an install can legitimately LACK: every local skill NOT reachable
// from the guided commands' seeds (meta/recommendations.json) through the
// dependency graph (agent -> skill, rule -> skill). Everything else arrives with
// its stack; these arrive only on an evidence match or a deliberate opt-in.
export function optionalSkills(recs: Recommendations, graph: SeedGraph, skillDirs: Set<string>): Set<string>
{
    const reachable = new Set<string>();
    for (const [, c] of Object.entries(seedClosures(recs, graph)))
    {
        for (const s of c.skills) if (skillDirs.has(s)) reachable.add(s);
    }

    return new Set([...skillDirs].filter(s => !reachable.has(s)));
}

// What each SEED installs, closed over the graph (an agent or rule pulls its skills).
// `general` is the opt-in list no stack owns, so it seeds nothing: a skill reachable only
// from there is absent unless the user deliberately adds it.
export function seedClosures(recs: Recommendations, graph: SeedGraph): Record<string, Closure>
{
    const out: Record<string, Closure> = {};
    const seeds: [string, Seed][] = [['ALWAYS', recs.always || {}], ...Object.entries(recs.stacks || {})];
    for (const [tag, seed] of seeds)
    {
        const c: Closure = { skills: new Set(seed.skills || []), agents: new Set(seed.agents || []), rules: new Set(seed.rules || []) };
        for (const kind of ['agents', 'rules'] as const)
        {
            for (const name of c[kind])
            {
                for (const s of (((graph[kind] || {})[name] || {}).skills || [])) c.skills.add(s);
            }
        }

        out[tag] = c;
    }

    // ALWAYS ships into every project, so every stack's closure contains it too - without this
    // union an always-on skill reads as 'absent everywhere' and the cross-stack check inverts.
    const always = out['ALWAYS'];
    for (const [tag, c] of Object.entries(out))
    {
        if (tag === 'ALWAYS' || always === undefined) continue;
        for (const kind of ['skills', 'agents', 'rules'] as const) for (const n of always[kind]) c[kind].add(n);
    }

    return out;
}

// The agents an install can legitimately LACK - the same computation as optionalSkills, one layer
// out. `related-project-analyzer` is the live case: it sits in recommendations.json's `general`
// list, so no stack seeds it and a project can carry the skill that names it without the seat.
export function optionalAgents(recs: Recommendations, graph: SeedGraph, agentNames: Set<string>): Set<string>
{
    const reachable = new Set<string>();
    for (const [, c] of Object.entries(seedClosures(recs, graph)))
    {
        for (const a of c.agents) if (agentNames.has(a)) reachable.add(a);
    }

    return new Set([...agentNames].filter(a => !reachable.has(a)));
}

// The stacks a given artifact is installed in. ALWAYS means every project, so an artifact
// seeded there may cite only skills that are ALSO everywhere.
// 39. An artifact NO seed installs (opt-in, evidence-gated, the `general` list) used to return an
// empty host set, which exempted it from the cross-stack check entirely - a citer with no closure
// was the one shape that could name anything. It is the opposite case: such an artifact can land in
// ANY project, so only what ships everywhere is guaranteed beside it. Its host is every stack.
/** The closure a tag names; one the map lacks is a bug, as it was when the lookup was read bare. */
export function closureOf(closures: Record<string, Closure>, tag: string): Closure
{
    const closure = closures[tag];
    if (closure === undefined) throw new TypeError(`no closure for '${tag}'`);
    return closure;
}

export function hostStacks(closures: Record<string, Closure>, kind: ClosureKind, name: string): Set<string>
{
    const stacks = Object.keys(closures).filter(t => t !== 'ALWAYS');
    if ((closureOf(closures, 'ALWAYS')[kind] || new Set()).has(name)) return new Set(stacks);

    const seeded = stacks.filter(t => closureOf(closures, t)[kind].has(name));

    return new Set(seeded.length > 0 ? seeded : stacks);
}

// The artifacts a given citer must NOT direct a load of without a guard: those missing from at
// least one stack the citer itself ships into. This is the general case of optionalSkills -
// a cross-cutting seat (the always-on agents) citing a stack skill is the same defect as citing
// an evidence-gated one, and it is the shape that actually bit: `angular-security` named by an
// agent installed in every project, .NET-only ones included.
// `layer` picks which roster the candidates come from: 'skills' (check 26) or 'agents' (check 36).
function absentFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, candidates: Iterable<string>, layer: ClosureKind): Set<string>
{
    const host = hostStacks(closures, kind, name);

    return new Set([...candidates].filter(c => [...host].some(t => !closureOf(closures, t)[layer].has(c))));
}

export function absentSkillsFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, skillDirs: Iterable<string>): Set<string>
{
    return absentFor(closures, kind, name, skillDirs, 'skills');
}

// 36. The same rule, for SEAT names. An agent name is cited exactly like a skill name and breaks the
// same way: loop-architecture-quality (ALWAYS) routes a red to four per-stack resolvers, so
// every install is missing at least two of them, and the optional-cite machinery scanned skill names
// only. A name inside the citer's own stack closure passes; anything else is described, not named.
export function absentAgentsFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, agentNames: Iterable<string>): Set<string>
{
    return absentFor(closures, kind, name, agentNames, 'agents');
}

// 55. Our own workflows are checked the way a PR reviewer would not bother to: an event field
// spliced into a `run` script is shell the PR author writes (a title of `"; curl ... | sh #` runs);
// a third-party action on a tag runs whatever that tag points at tomorrow; `pull_request_target`
// checking out the PR head hands a fork's code the base repo's secrets. GitHub-owned actions
// (`actions/`, `github/`) and local ones (`./`) may float; everything else pins a 40-hex commit.
const WORKFLOW_EVENT_SPLICE = /\$\{\{\s*github\.(event\.|head_ref)[^}]*\}\}/;
export function lintWorkflows(files: { file: string; text: string }[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        let doc: unknown;
        try { doc = yaml.load(text); }
        catch (err) { out.push(`workflow ${file}: not parseable YAML - ${errorMessage(err).split('\n')[0]}`); continue; }
        if (!isObject(doc)) continue;
        const on = doc.on === undefined ? doc.true : doc.on;
        const triggers: unknown[] = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on || {});
        const prTarget = triggers.includes('pull_request_target');
        for (const [jobName, job] of Object.entries(isObject(doc.jobs) ? doc.jobs : {}))
        {
            const steps: unknown[] = (isObject(job) && Array.isArray(job.steps)) ? job.steps : [];
            steps.forEach((step, i) =>
            {
                if (!isObject(step)) return;
                const where = `workflow ${file}: job ${jobName} step ${i + 1}`;
                if (typeof step.run === 'string')
                {
                    const m = WORKFLOW_EVENT_SPLICE.exec(step.run);
                    if (m) out.push(`${where}: \`${m[0]}\` is spliced into run - pass it through env: and read "$VAR"`);
                }
                if (typeof step.uses === 'string')
                {
                    const u = step.uses.trim();
                    const owned = /^(actions|github)\//.test(u) || u.startsWith('./');
                    const pinned = /@[0-9a-f]{40}$/.test(u) || /^docker:\/\/.+@sha256:[0-9a-f]{64}$/.test(u);
                    if (!owned && !pinned) out.push(`${where}: \`${u}\` floats on a tag - pin the 40-hex commit, the tag as a trailing comment`);
                }
                const ref = isObject(step.with) && typeof step.with.ref === 'string' ? step.with.ref : '';
                if (prTarget && /github\.(event\.pull_request\.head|head_ref)/.test(ref))
                    out.push(`${where}: pull_request_target checks out the PR head (\`${ref}\`) - fork code with the base repo's secrets`);
            });
        }
    }
    return out;
}
export function workflowFiles(): { file: string; text: string }[]
{
    const dir = path.join(ROOT, '.github', 'workflows');
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).sort(); } catch { return []; }
    return names.map((n) => ({ file: `.github/workflows/${n}`, text: fs.readFileSync(path.join(dir, n), 'utf8') }));
}

// 15b. An AGENT description is capped far below check 15: the dispatcher's listing carries every enabled
// seat's description in the first call of every session (pilot 2, 2026-09-27: 13.5k chars for 30 seats).
// The description is the 'Use when...' sentence plus its 'Do NOT use' clause; the rest lives in the
// agent's body, which only a dispatched seat pays for.
const AGENT_DESC_LIMIT = 300;
export function lintAgentDescription(label: string, description: unknown): string[]
{
    if (typeof description !== 'string' || description.length <= AGENT_DESC_LIMIT) return [];
    return [`${label} description is ${description.length} chars (> ${AGENT_DESC_LIMIT}) - keep the 'Use when...' sentence and its 'Do NOT use' clause, and move the rest into the agent body`];
}
// 15b's shape (2.1.5 M55): the clause, and ONE `## Scope` section holding what the cap cut - code-style-analyzer
// had no clause, test-coverage-analyzer two Scope headings (the second its dispatch inputs), a resolver none.
export function lintAgentShape(label: string, description: unknown, body?: unknown): string[]
{
    const out: string[] = [];
    if (typeof description === 'string' && !/\b(Do NOT use|Not for)\b/.test(description))
        out.push(`${label} description has no 'Do NOT use' or 'Not for' clause - the listing is where a dispatcher learns when not to pick the seat`);
    const scopes = (String(body || '').match(/^## Scope[ \t]*$/gm) || []).length;
    if (scopes !== 1) out.push(`${label} has ${scopes} '## Scope' sections (want exactly 1) - the 'Use when...' paragraph and what the 300-char description left out live there`);
    return out;
}

// 15d (2.1.6 M59). A seat with a `## Loop` section runs until a gate turns green, and its prose bound ('5
// cycles', '3 attempts') is one the model can talk itself past. `maxTurns` is the runtime's backstop: at the
// cap Claude Code returns the output marked partial (code.claude.com/docs/en/sub-agents). A cap set anywhere
// must be a positive integer - a quoted or zero value is either ignored or no cap at all.
export function lintAgentTurnCap(label: string, meta: unknown, body?: unknown): string[]
{
    const out: string[] = [];
    const has = Boolean(meta) && Object.prototype.hasOwnProperty.call(meta, 'maxTurns');
    const turns: unknown = isObject(meta) ? meta['maxTurns'] : undefined;
    if (has && !(typeof turns === 'number' && Number.isInteger(turns) && turns > 0))
        out.push(`${label} maxTurns must be a positive integer (got ${JSON.stringify(turns)})`);
    if (!has && /^## Loop(?:[ \t]+\([^)\n]*\))?[ \t]*$/m.test(String(body || '')))
        out.push(`${label} has a '## Loop' section but no maxTurns - a loop seat carries a runaway cap, twice the most turns measured for its kind`);
    return out;
}

// 15c. A SKILL description is capped too, for the skill listing's own budget: Claude Code lists every
// model-invocable skill's description (with `when_to_use` appended) in every turn, within 1% of the
// context window - 8,000 chars on a 200K window - and past it drops whole descriptions, the trigger words
// with them (live check F3, 2026-09-29: '39 skills, 19901 chars > 8000'). The description is the trigger
// line - 'Use when' plus the strongest trigger phrases and one 'Not for' boundary; examples, version floors
// and 'Covers ...' lists live in the body's '## When to use' section. Manual skills are capped as well: the
// cap is one shape for every skill, and a flipped `disable-model-invocation` must not blow the budget.
export const SKILL_DESC_LIMIT = 160;
export function lintSkillDescription(label: string, description: unknown, whenToUse?: unknown): string[]
{
    if (typeof description !== 'string') return [];
    const extra = typeof whenToUse === 'string' ? whenToUse.length : 0;
    const total = description.length + extra;
    if (total <= SKILL_DESC_LIMIT) return [];
    const what = extra ? 'description + when_to_use' : 'description';
    return [`${label} ${what} is ${total} chars (> ${SKILL_DESC_LIMIT}) - keep 'Use when' / 'Load when' plus the strongest trigger phrases and one 'Not for' boundary, and move the rest into the body's '## When to use' section`];
}

// A skill body may point at a SIBLING skill's reference file as a locating pointer ('`csharp` (its
// `references/concurrency.md`)'). Nothing loads it, so a sibling rename dangles the pointer silently
// - the reader is sent to a file that no longer exists and nothing in the repo notices. Every
// `references/<file>.md` a skill names must resolve: in its own folder, in the sibling skill named
// beside it (a backticked skill name within the preceding ~160 chars), or - for a pointer that
// describes the owner by capability instead of naming it - in SOME skill folder.
export function lintReferencePointers(skillsDir: string, skillDirs: string[], fsLike: FsLike = fs): string[]
{
    const findings: string[] = [];
    const dirSet = new Set(skillDirs);
    const has = (d: string, rel: string): boolean => fsLike.existsSync(path.join(skillsDir, d, rel));
    for (const d of skillDirs)
    {
        const files = [path.join(skillsDir, d, 'SKILL.md')];
        const refDir = path.join(skillsDir, d, 'references');
        if (fsLike.existsSync(refDir)) for (const r of fsLike.readdirSync(refDir)) if (r.endsWith('.md')) files.push(path.join(refDir, r));
        for (const file of files)
        {
            if (!fsLike.existsSync(file)) continue;
            const text = fsLike.readFileSync(file, 'utf8');
            const re = /`(references\/[A-Za-z0-9._\/-]+\.md)`/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(text)) !== null)
            {
                const rel = (m[1] ?? '');
                if (has(d, rel)) continue;
                const ctx = text.slice(Math.max(0, m.index - 160), m.index);
                const named = [...ctx.matchAll(/`([a-z0-9-]+)`/g)].map(x => x[1] ?? '').filter(n => dirSet.has(n) && n !== d);
                const label = path.relative(skillsDir, file);
                if (named.length > 0)
                {
                    if (!named.some(n => has(n, rel)))
                        findings.push(`${label}: points at \`${rel}\` beside \`${named.join('`/`')}\` and none of them has that file - a sibling rename dangled the pointer; fix the path or the name`);
                }
                else if (![...dirSet].some(n => has(n, rel)))
                {
                    findings.push(`${label}: points at \`${rel}\` which no skill folder holds - the file was renamed or removed under the pointer`);
                }
            }
        }
    }
    return findings;
}

const MCP_GRANT = /^mcp__[a-z0-9][a-z0-9_-]*(?:__(?:\*|[A-Za-z0-9_-]+))?$/;

export function lintAgentTools(label: string, text?: string): string[]
{
    const line = /^tools:\s*(.+)$/m.exec(text || '');
    if (!line) return [];

    return (line[1] ?? '').split(',').map(t => t.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
        .filter(t => !TOOL_NAMES.has(t) && !MCP_GRANT.test(t))
        .map(t => `${label} grants tool '${t}', which is not a Claude Code tool name or an `
            + `mcp__<server>[__<tool>] grant - a dead entry grants nothing and fails silently; fix the `
            + `spelling or drop it (tool names: https://code.claude.com/docs/en/tools-reference)`);
}

// 64. The installer knows an older stack copy of a skill from a project's own by its heading (frontmatter `name` +
// `description`): meta/skill-headings.json hashes every heading the stack has shipped, generated from git history by
// scripts/skill-headings.mts. A current heading missing from it means a description changed without the generator run -
// the copies made under it would read as the project's own once the next change lands (M3, 2026-10-16: 42 such copies
// in two installs were never updated).
export function lintSkillHeadings(root = ROOT)
{
    const past = pastHeadings(root);
    if (!past.size) return ['meta/skill-headings.json is missing or unreadable - run `npm run skill-headings` (check 64)'];
    const skillsDir = path.join(root, 'stack', 'skills');
    const out: string[] = [];
    for (const name of fs.readdirSync(skillsDir).sort())
    {
        const file = path.join(skillsDir, name, 'SKILL.md');
        if (!fs.existsSync(file)) continue;
        const heading = headingOf(fs.readFileSync(file, 'utf8'));
        const pastFor = past.get(name);
        if (heading && !(pastFor && pastFor.has(headingHash(heading))))
            out.push(`stack/skills/${name}/SKILL.md: its heading (name + description) is not in meta/skill-headings.json - run \`npm run skill-headings\` (check 64)`);
    }
    return out;
}

// 69. Every skill folder whose scripts/ holds a .js ships the CommonJS marker beside it (F12, the 2026-10-28 workspace
// run): the scripts are CommonJS, and copied into a project whose package.json says "type": "module" they died on their
// first require. The marker rides the copy, the hash and uninstall like any other file of the skill.
export function checkSkillScriptMarkers(root = ROOT)
{
    const skillsDir = path.join(root, 'stack', 'skills');
    const out: string[] = [];
    let names: string[] = [];
    try { names = fs.readdirSync(skillsDir).sort(); } catch { return out; }
    for (const name of names)
    {
        const dir = path.join(skillsDir, name, 'scripts');
        let files: string[] = [];
        try { files = fs.readdirSync(dir); } catch { continue; }
        if (!files.some((f) => /\.(js|mts)$/.test(f))) continue;
        let have: string | null = null;
        try { have = fs.readFileSync(path.join(dir, 'package.json'), 'utf8'); } catch { have = null; }
        if (have !== COMMONJS_MARKER)
            out.push(`stack/skills/${name}/scripts/package.json: missing or not { "type": "commonjs" } - a skill script dies in a "type": "module" project (check 69)`);
    }
    return out;
}

// 43. A seat grants no MCP server, and a seat that runs the handoff bus holds Bash. The user's ruling of 2026-10-24:
// the stack depends on no MCP server - a seat navigates with the LSP and grep, checks docs with WebFetch, and hands off
// through `node .claude/hooks/handoff.js`, which needs Bash (the alfred-memory grant this check required before is
// gone). Tool preferences phase 4 is where a seat may hold a server again, behind its own gate. An agent with no
// `tools:` line inherits every tool, so it has nothing to fix.
// The one lift (the user, 2026-12-10, 'Read-only grant'): a seat may name serena's `jobs.navigation` tools
// (meta/tool-adapters.json) as exact names, and a seat that holds `LSP` holds all of them, so a new seat cannot miss one.
// Any other server, any other serena tool and a whole-serena grant still fail; a removal line names no server at all.
export function lintAgentServerFree(label: string, text: string, grants: string[] = navigationGrants()): string[]
{
    const out: string[] = [];
    const line = /^tools:\s*(.+)$/m.exec(text || '');
    if (!line) return out;
    const removed = /^disallowedTools:\s*(.+)$/m.exec(text || '');
    const tools = (line[1] ?? '').split(',').map(s => s.trim());
    const servers = [...tools.filter(s => !grants.includes(s)), ...(removed ? (removed[1] ?? '').split(',').map(s => s.trim()) : [])].filter(s => s.startsWith('mcp__'));
    if (servers.length) out.push(`${label} names MCP server tools (${servers.join(', ')}) - the stack depends on no MCP server, so a seat holds built-in tools and ${REGISTERED_SERVER}'s read-only navigation tools only`);
    const missing = grants.filter(g => !tools.includes(g));
    if (tools.includes('LSP') && missing.length)
        out.push(`${label} holds LSP but not ${missing.join(', ')} - a seat that navigates holds all of ${REGISTERED_SERVER}'s read-only navigation tools (meta/tool-adapters.json jobs.navigation); add them to its row in meta/seat-tools.json`);
    if (/handoff\.js (put|list)/.test(text) && !tools.includes('Bash'))
        out.push(`${label} runs \`node .claude/hooks/handoff.js\` but its tools: allowlist holds no Bash - the handoff bus runs through it`);
    return out;
}

// 43, the rows' side: a meta/seat-tools.json row names a server only for serena's `jobs.navigation` tools, and a row that
// holds LSP names all of them (the generator turns each into its exact registered-name tool).
export function lintSeatRowsServerFree(rows: Record<string, unknown[]> = loadSeatRows(), navigation: string[] = navigationTools()): string[]
{
    const out: string[] = [];
    const grant = (tool: string): string => `${REGISTERED_SERVER}:${tool}`;
    for (const [seat, row] of Object.entries(rows))
    {
        const tokens = row.map(String);
        const named = tokens.filter(t => t.includes(':') && !navigation.map(grant).includes(t));
        if (named.length) out.push(`meta/seat-tools.json: ${seat} names server tools (${named.join(', ')}) - a row names ${REGISTERED_SERVER}'s read-only navigation tools (${navigation.join(', ')}) and no other server tool`);
        const missing = navigation.filter(t => !tokens.includes(grant(t)));
        if (tokens.includes('LSP') && missing.length)
            out.push(`meta/seat-tools.json: ${seat} holds LSP but not ${missing.map(grant).join(', ')} - a row that navigates holds all of ${REGISTERED_SERVER}'s read-only navigation tools`);
    }
    return out;
}

// 41. A reference over 100 lines opens with a table of contents, inside the first 15 lines. Without
// one a seat has to read the whole file to find out whether the answer is in it, which is the exact
// cost a reference exists to avoid - and the 2026-09-12 audits counted 21 such files across the
// collection, the largest at 288 lines. A heading or bold line saying Contents / TOC / Table of
// contents counts, and so does a bare anchor list (two or more `[...](#...)` links).
export function lintReferenceContents(skillsDir: string, skillDirs: string[], fsLike: FsLike = fs): string[]
{
    const findings: string[] = [];
    for (const d of skillDirs)
    {
        const refDir = path.join(skillsDir, d, 'references');
        if (!fsLike.existsSync(refDir)) continue;
        for (const r of fsLike.readdirSync(refDir).filter(f => f.endsWith('.md')))
        {
            const lines = fsLike.readFileSync(path.join(refDir, r), 'utf8').split('\n');
            if (lines.length <= 100) continue;
            const head = lines.slice(0, 15);
            const named = head.some(l => /^(?:#{1,6}\s|\s*\*\*).*\b(?:contents|toc|table of contents)\b/i.test(l));
            const anchors = head.filter(l => /\[[^\]]+\]\(#[^)]+\)/.test(l)).length;
            if (named || anchors >= 2) continue;
            findings.push(`${d}/references/${r}: ${lines.length} lines with no table of contents in its first 15 - `
                + `open it with a Contents list of its own section anchors, so a seat can see what is in the file `
                + `without reading all of it`);
        }
    }

    return findings;
}
