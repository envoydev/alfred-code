// What each seed installs, closed over the dependency graph, and so which skills and seats an install can lack. Pure.
import type { Closure, ClosureKind, Recommendations, Seed, SeedGraph } from './types.mts';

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

/** The closure a tag names; one the map lacks is a bug, as it was when the lookup was read bare. */
export function closureOf(closures: Record<string, Closure>, tag: string): Closure
{
    const closure = closures[tag];
    if (closure === undefined) throw new TypeError(`no closure for '${tag}'`);
    return closure;
}

// The stacks a given artifact is installed in. ALWAYS means every project, so an artifact
// seeded there may cite only skills that are ALSO everywhere.
// 39. An artifact NO seed installs (opt-in, evidence-gated, the `general` list) can land in ANY project,
// so only what ships everywhere is guaranteed beside it: its host is every stack.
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
// same way: loop-quality (ALWAYS) routes a red to four per-stack resolvers, so
// every install is missing at least two of them, and the optional-cite machinery scanned skill names
// only. A name inside the citer's own stack closure passes; anything else is described, not named.
export function absentAgentsFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, agentNames: Iterable<string>): Set<string>
{
    return absentFor(closures, kind, name, agentNames, 'agents');
}
