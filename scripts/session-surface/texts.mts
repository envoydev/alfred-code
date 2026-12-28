// What the map reads out of a file's text. Pure.
import { listedTools } from '../always-on-surface.mts';
import { frontmatterValue } from '../core/frontmatter.mts';
import { BRAND } from '../install/brand.mts';
import { HOUSE, USER } from './constants.mts';
import type { Inventory } from './types.mts';

const OUTER_QUOTES = /^(["'])(.*)\1$/;
const TOOLS_WRAP = /^ \(Tools: |\)$/g;
const MCP_PREFIX = 'mcp__';

export const bodyOf = (text: unknown): string => String(text).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');

/**
 * Lists the MCP servers a seat's `tools:` grants, each as its tool prefix (`mcp__<server>`, `mcp__plugin_<plugin>_<server>`):
 * a whole-server grant is the prefix itself, a one-tool grant the prefix plus `__<tool>`.
 */
export const grantedServers = (fm: string): string[] => [...new Set(listedTools(fm).replace(TOOLS_WRAP, '').split(',').map((tool) => tool.trim())
    .filter((tool) => tool.startsWith(MCP_PREFIX)).map((tool) => `${MCP_PREFIX}${tool.slice(MCP_PREFIX.length).split('__')[0]}`))];

export const ownerOfPlugin = (spec: string, inventory: Inventory): string =>
{
    const [name = '', market] = spec.split('@');
    if (market === BRAND.marketplace) return HOUSE;
    return inventory.plugins.has(name) ? `plugin:${name}` : USER;
};

/** Lists the `@path` imports of a memory file, code spans and fenced blocks left out. */
export function importsOf(text: unknown): string[]
{
    const prose = String(text).replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '').replace(/`[^`\n]*`/g, '');
    return [...prose.matchAll(/(?:^|\s)@((?:~\/|\.{0,2}\/)?[^\s@`]*[/.][^\s@`]*)/g)].map((m) => (m[1] ?? '').replace(/[.,;:)]+$/, ''));
}

/** Reads a frontmatter list, inline (`a, b` or `[a, b]`) or one `- item` a line. */
export const parseList = (fm: string, key: string): string[] =>
{
    const inline = frontmatterValue(fm, key);
    if (inline) return inline.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(OUTER_QUOTES, '$2')).filter(Boolean);
    const m = new RegExp(`^${key}:[ \\t]*\\r?\\n((?:[ \\t]+-[ \\t]+.*(?:\\r?\\n|$))+)`, 'm').exec(fm);
    return m ? (m[1] ?? '').split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, '').trim().replace(OUTER_QUOTES, '$2')).filter(Boolean) : [];
};
