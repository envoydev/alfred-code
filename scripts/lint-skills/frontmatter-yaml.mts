// A markdown file's frontmatter as YAML, read the one way for every check. Pure.
import * as yaml from 'js-yaml';
import { FRONTMATTER } from '../core/frontmatter-constants.mts';
import { isObjectOrArray } from '../core/values.mts';

/** A js-yaml failure reads `reason` before `message`. */
function yamlFailure(err: unknown): string
{
    if (err instanceof Error) return String(('reason' in err && err.reason) || err.message);
    return String(undefined);
}

/**
 * The frontmatter a check rests on, or the finding that says why there is none.
 * @param label - The file as its finding names it.
 * @returns The mapping, or one finding: no block, no YAML, or no mapping.
 */
export function frontmatterMapping(label: string, text: string): { meta: Record<string, unknown> } | { finding: string }
{
    const block = FRONTMATTER.exec(text);
    if (!block) return { finding: `${label} has no YAML frontmatter block` };
    let meta: unknown;
    try { meta = yaml.load(block[1] ?? ''); }
    catch (err) { return { finding: `${label} frontmatter is not valid YAML: ${yamlFailure(err)}` }; }
    return isObjectOrArray(meta) && !Array.isArray(meta) ? { meta } : { finding: `${label} frontmatter did not parse to a mapping` };
}

/** The frontmatter's mapping, or {} where there is none to read: checks 1 and 18 report that file, so no other check does. */
export function frontmatterMeta(text: string): Record<string, unknown>
{
    const read = frontmatterMapping('', text);
    return 'meta' in read ? read.meta : {};
}

/** The skills a `skills:` list preloads, a plugin's namespace dropped (`superpowers:x` is `x`). */
export function preloadedSkills(text: string): string[]
{
    const { skills } = frontmatterMeta(text);
    return Array.isArray(skills) ? skills.map((name) => String(name).split(':').pop() ?? '') : [];
}
