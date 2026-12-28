// The checks over the frontmatter of the skills, the rules and the seats (checks 1, 15, 16 and 18). Pure.
import { FRONTMATTER } from '../core/frontmatter-constants.mts';
import { DESC_LIMIT } from './constants.mts';
import { frontmatterMapping } from './frontmatter-yaml.mts';
import { lintAgentDescription, lintAgentShape, lintAgentTurnCap } from './seat-checks.mts';
import { lintSkillDescription } from './skill-checks.mts';

const filled = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';

/** Check 1 over one SKILL.md, with the two flags check 19 compares with the page. */
export function skillFrontmatter(dir: string, text: string): { findings: string[]; manual: boolean; modelOnly: boolean }
{
    const label = `skills/${dir}/SKILL.md`;
    const read = frontmatterMapping(label, text);
    if ('finding' in read) return { findings: [read.finding], manual: false, modelOnly: false };
    const { meta } = read;
    const findings: string[] = [];
    if (meta['name'] !== dir) findings.push(`${label} frontmatter name is '${meta['name']}', expected '${dir}'`);
    if (!filled(meta['description'])) findings.push(`${label} frontmatter has no non-empty 'description'`);
    return { findings, manual: meta['disable-model-invocation'] === true, modelOnly: meta['user-invocable'] === false };
}

/** Check 18 over one rule: a description where it is pathless, a list of globs where it is path-scoped. */
export function ruleFrontmatterFindings(file: string, text: string): string[]
{
    const read = frontmatterMapping(`rules/${file}`, text);
    if ('finding' in read) return [read.finding];
    const { description, paths } = read.meta;
    const scoped = Array.isArray(paths) && paths.length > 0 && paths.every((glob: unknown) => typeof glob === 'string');
    return filled(description) || scoped ? [] : [`rules/${file} frontmatter needs a non-empty 'description' (pathless) or a 'paths' string array (path-scoped)`];
}

/** Check 18 over one seat: its name is its file's, and the house keys are there. */
export function seatFrontmatterFindings(file: string, text: string): string[]
{
    const label = `agents/${file}`;
    const read = frontmatterMapping(label, text);
    if ('finding' in read) return [read.finding];
    const { meta } = read;
    const expected = file.replace(/\.md$/, '');
    return [
        ...(meta['name'] === expected ? [] : [`${label} frontmatter name is '${meta['name']}', expected '${expected}'`]),
        ...['description', 'model', 'effort', 'tools'].filter((key) => !filled(meta[key])).map((key) => `${label} frontmatter has no non-empty '${key}'`),
    ];
}

/** Check 15 with its caps per kind (15b, 15c, 15d). A file with no mapping to read has its finding from check 1 or 18. */
export function descriptionFindings(kind: 'skill' | 'seat', label: string, text: string): string[]
{
    const read = frontmatterMapping(label, text);
    if ('finding' in read) return [];
    const { meta } = read;
    const { description } = meta;
    const long = typeof description === 'string' && description.length > DESC_LIMIT
        ? [`${label} description is ${description.length} chars (> ${DESC_LIMIT}) - trim it; every description is always-on context in every install`] : [];
    if (kind === 'skill') return [...long, ...lintSkillDescription(label, description, meta['when_to_use'])];
    const body = text.replace(FRONTMATTER, '');
    return [...long, ...lintAgentDescription(label, description), ...lintAgentShape(label, description, body), ...lintAgentTurnCap(label, meta, body)];
}

/** Check 16: a seat told to invoke the Skill tool holds it, or it deadlocks on the convention gate the instruction exists to satisfy. */
export function skillGrantFindings(label: string, text: string): string[]
{
    const tools = (/^tools:\s*(.+)$/m.exec(text)?.[1] ?? '').split(',').map((tool) => tool.trim());
    if (!/invoke the Skill tool/i.test(text) || tools.includes('Skill')) return [];
    return [`${label} tells the agent to invoke the Skill tool but 'Skill' is not in its tools: allowlist - it would deadlock on the convention gate`];
}
