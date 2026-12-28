// The items a markdown file names: its frontmatter, its body and the backticked tokens the catalogs know. Pure.
import * as yaml from 'js-yaml';
import { FRONTMATTER } from '../core/frontmatter-constants.mts';
import type { Catalogs, Categories } from './types.mts';
import { isObjectOrArray } from '../core/values.mts';

/** The parsed frontmatter, or null where there is none, it does not parse or it is no object. */
export function frontmatterOf(text: string): Record<string, unknown> | null
{
    const block = FRONTMATTER.exec(text)?.[1];
    if (!block) return null;
    try { const meta = yaml.load(block); return isObjectOrArray(meta) ? meta : null; }
    catch { return null; }   // check 18 in the lint already flags bad rule YAML
}

export function bodyAfterFrontmatter(text: string): string
{
    const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
    return m ? (m[1] ?? text) : text;
}

// Every distinct backticked token in the text (content between a pair of
// backticks, trimmed). Catalog membership - not a shape regex - decides what is
// an edge, so single-word MCPs (`navigation`, `documentation`) resolve as well as
// hyphenated ones (`chrome-control`). Tokenized LINE BY LINE - a markdown inline-code
// span never crosses a line, so scanning each line independently prevents a stray
// or odd backtick count (including a ```` ```bash ```` fence line) from desyncing
// the open/close pairing into later lines.
export function backtickedTokens(text: string): Set<string>
{
    const tokens = new Set<string>();
    for (const line of text.split(/\r?\n/))
    {
        for (const m of line.matchAll(/`([^`]+)`/g)) tokens.add((m[1] ?? '').trim());
    }

    return tokens;
}

// Resolve the owning plugin for a token: either the token itself is a plugin
// catalog name, or its colon prefix (`plugin:skill` namespacing) is.
export function pluginFromToken(token: string, plugins: Set<string>): string | null
{
    if (plugins.has(token)) return token;
    const i = token.indexOf(':');
    if (i === -1) return null;
    const prefix = token.slice(0, i);
    return plugins.has(prefix) ? prefix : null;
}

export function categorize(tokens: Set<string>, cat: Pick<Catalogs, 'skills' | 'agents' | 'mcps' | 'mcpEdges' | 'plugins'>): Categories
{
    const pick = (set: Set<string>): string[] => [...tokens].filter(t => set.has(t)).sort();
    const plugins = new Set<string>();
    for (const t of tokens)
    {
        const p = pluginFromToken(t, cat.plugins);
        if (p) plugins.add(p);
    }

    return { skills: pick(cat.skills), agents: pick(cat.agents), mcps: pick(cat.mcpEdges || cat.mcps), plugins: [...plugins].sort() };
}
