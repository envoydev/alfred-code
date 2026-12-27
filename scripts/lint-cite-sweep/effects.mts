// The lint's cite sweep: every shipped skill, seat, rule and the base template read once, and each named cite in it judged
// (checks 25, 26, 27, 36 and 37). The file reads sit here; the judges are lint-skills/cites.mts and suggestion-edges.mts.
import fs from 'node:fs';
import path from 'node:path';
import { lintOptionalCites, lintPluginCites } from '../lint-skills/cites.mts';
import { absentAgentsFor, absentSkillsFor, closureOf, hostStacks, optionalAgents, optionalSkills, seedClosures } from '../lint-skills/seed-closures.mts';
import { AGENTS_DIR } from '../core/repo-paths.mts';
import { AGENTS_TEMPLATE, CLAUDE_RULES_DIR, ROOT, SKILLS_DIR } from '../lint-skills/constants.mts';
import type { CiteOptions, ClosureKind, Recommendations, SeedGraph } from '../lint-skills/types.mts';
import { flag } from '../lint-skills/findings.mts';
import { MARKDOWN } from './constants.mts';
import { lintSuggestionEdges } from './suggestion-edges.mts';
import type { ScannedFile } from './types.mts';

const readMeta = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', name), 'utf8'));
const markdownIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => MARKDOWN.test(name)) : []);

// Each file with the artifact that OWNS it, so check 26 can ask which stacks ship it: a skill's references belong to the skill,
// a seat or a rule to itself.
function scannedFiles(skillDirs: readonly string[]): ScannedFile[]
{
    const scanned: ScannedFile[] = [];
    for (const dir of skillDirs)
    {
        const skillFile = path.join(SKILLS_DIR, dir, 'SKILL.md');
        if (fs.existsSync(skillFile)) scanned.push({ label: `skills/${dir}/SKILL.md`, file: skillFile, kind: 'skills', owner: dir });
        const references = path.join(SKILLS_DIR, dir, 'references');
        for (const name of markdownIn(references)) scanned.push({ label: `skills/${dir}/references/${name}`, file: path.join(references, name), kind: 'skills', owner: dir });
    }
    const flat: [ClosureKind, string][] = [['agents', AGENTS_DIR], ['rules', CLAUDE_RULES_DIR]];
    for (const [kind, dir] of flat)
        for (const name of markdownIn(dir)) scanned.push({ label: `${kind}/${name}`, file: path.join(dir, name), kind, owner: name.replace(MARKDOWN, '') });
    scanned.push({ label: 'AGENTS.template.md', file: AGENTS_TEMPLATE, kind: null, owner: null });
    return scanned;
}

/**
 * Flags every named cite an install can lack.
 * @param skillDirs - the folders of stack/skills/.
 * @param pluginNames - every plugin the manifest lists, a commented row included.
 */
export function sweepCites(skillDirs: readonly string[], pluginNames: Set<string>): void
{
    const recs = readMeta('recommendations.json') as Recommendations;
    const graph = readMeta('stack-graph.json') as SeedGraph;
    const skills = new Set(skillDirs);
    const seats = new Set(markdownIn(AGENTS_DIR).map((name) => name.replace(MARKDOWN, '')));
    const optional = optionalSkills(recs, graph, skills);
    const optionalSeats = optionalAgents(recs, graph, seats);
    const closures = seedClosures(recs, graph);

    for (const { label, file, kind, owner } of scannedFiles(skillDirs))
    {
        const text = fs.readFileSync(file, 'utf8');
        // 25. Cross-skill LOAD directives must not name a skill the install can lack. Optional skills (not reachable from any
        //     seed closure - evidence-gated or opt-in only) are absent in most projects, so an unguarded 'load `x`' makes the
        //     model call a skill that is not there and take an 'Unknown skill' error.
        for (const finding of lintOptionalCites(label, text, optional, { agents: optionalSeats, self: owner })) flag(finding);

        // 27. No install edge from a name: the removed `suggests:` frontmatter must not return.
        for (const finding of lintSuggestionEdges(label, text)) flag(finding);

        // 37. A plugin-qualified name carries its content clause or it teaches nothing.
        for (const finding of lintPluginCites(label, text, pluginNames)) flag(finding);

        // 26 + 36. Cross-stack coupling: a load directive naming a skill (26) or a seat (36) that is absent from at least one
        //     stack the CITING artifact itself ships into. Check 25 is the special case where the target reaches no stack at
        //     all; this is the one that bit in practice - a cross-cutting agent installed in every project naming
        //     `angular-security`, which a .NET-only install never has.
        if (kind === null) continue;
        const absent = absentSkillsFor(closures, kind, owner, skills);
        for (const name of absent) if (optional.has(name)) absent.delete(name);   // already reported above
        const absentSeats = absentAgentsFor(closures, kind, owner, seats);
        for (const name of absentSeats) if (optionalSeats.has(name)) absentSeats.delete(name);
        const hosts = [...hostStacks(closures, kind, owner)];
        const options: CiteOptions = {
            agents: absentSeats,
            self: owner,
            citerKind: kind.replace(/s$/, ''),
            absentIn: (name: string, layer: 'agents' | 'skills'): string[] => hosts.filter((stack) => !closureOf(closures, stack)[layer].has(name)),
        };
        for (const finding of lintOptionalCites(label, text, absent, options)) flag(finding);
    }
}
