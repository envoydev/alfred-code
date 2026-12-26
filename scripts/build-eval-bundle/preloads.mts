// The `skills:` preloads of a bundled agent, spelled as the bundle's plugin names them. Pure.
import { FRONTMATTER } from '../core/frontmatter-constants.mts';
import { CORE } from '../plugin-placement.mts';

const SKILLS_KEY = /^skills:\s*$/;
const LIST_ITEM = /^\s*-/;
const BARE_ITEM = /^(\s*-\s*)([a-z0-9-]+)\s*$/;

/** Bare house preloads in the frontmatter `skills:` list become `alfred-code:<name>`; a name with a colon belongs to another plugin and is left alone. */
export function scopePreloads(text: string, houseSkills: ReadonlySet<string>): string
{
    const found = FRONTMATTER.exec(text);
    if (found === null) return text;
    let inSkills = false;
    const lines = (found[1] ?? '').split('\n').map((line) =>
    {
        if (SKILLS_KEY.test(line)) { inSkills = true; return line; }
        if (inSkills && !LIST_ITEM.test(line) && line.trim() !== '') inSkills = false;
        if (!inSkills) return line;
        return line.replace(BARE_ITEM, (all: string, lead: string, name: string) => (houseSkills.has(name) ? `${lead}${CORE}:${name}` : all));
    });
    return `---\n${lines.join('\n')}\n---${text.slice(found[0].length)}`;
}
