// The Cursor `.mdc` text of one store rule: a pure function - frontmatter map, the marker line, then the rule's rendered body.
import { FRONTMATTER_FENCE, RULE_MARKER, descriptionOf, pathsOf, render } from '../../../stack/hooks/rules-session-read.mts';
import { BOM, DESCRIPTION_FALLBACK, GLOB_JOIN, GLOB_SEPARATOR } from './constants.mts';

// The file text for the store rule `raw` named `name`; null when a `paths` pattern holds a comma, so no file is written.
export function mdcText(raw: string, name: string): string | null
{
    const text = raw.startsWith(BOM) ? raw.slice(BOM.length) : raw;
    const patterns = pathsOf(text);
    if (patterns.some((pattern) => pattern.includes(GLOB_SEPARATOR))) return null;
    const description = descriptionOf(text) ?? DESCRIPTION_FALLBACK(name);
    const scope = patterns.length > 0 ? [`globs: ${patterns.join(GLOB_JOIN)}`, 'alwaysApply: false'] : ['alwaysApply: true'];
    return [FRONTMATTER_FENCE, `description: ${JSON.stringify(description)}`, ...scope, FRONTMATTER_FENCE, RULE_MARKER, render(text), ''].join('\n');
}
