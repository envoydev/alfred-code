// awareness-doc-text.mts - the inventory doc and the skill's own references read as text: sections, the policy block, the MCP rows and a copy target. Nothing here touches the file system.
import type { PolicyBlock } from './awareness-types.mts';

const sectionsOf = (text: string | null): Map<string, string> =>
{
    const map = new Map<string, string>();
    let head = '(preamble)';
    let buf: string[] = [];
    for (const line of (text || '').split(/\r?\n/))
    {
        if (/^## /.test(line)) { map.set(head, buf.join('\n').trim()); head = line.trim(); buf = []; }
        else buf.push(line);
    }
    map.set(head, buf.join('\n').trim());
    return map;
};

export const normalize = (t: string | null): string => (t || '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');
export const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

// The Captured line is the run's date, so it never counts as a change: an identical rewrite stays skipped on a later day.
export const withoutCaptured = (t: string): string => t.replace(/^Captured:.*\n/m, '');

// The policy block ships VERBATIM from the skill - it is the ONE home of the house usage policy and
// its `policy-rev` stamp is what tells a current copy from a two-release-old one. The skill's copy
// carries the `<docs-path>` placeholder the generated rule must resolve, so the comparison puts it
// back before it compares.
export function policyBlock(text: string | null): PolicyBlock
{
    const lines = (text || '').split(/\r?\n/);
    const at = lines.findIndex((l) => /<!--\s*policy-rev:\s*[0-9a-f]+\s*-->/.test(l));
    if (at === -1) return { rev: null, lines: [] };
    const rev = (/policy-rev:\s*([0-9a-f]+)/.exec(lines[at] as string) || [])[1];
    const body = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const line = lines[i] as string;
        if (/^#{1,6} /.test(line) || /^```/.test(line)) break;
        body.push(line);
    }
    return { rev, lines: body.map((l) => l.trim()).filter(Boolean) };
}

export function mcpRowsOf(text: string | null): string[] | null
{
    const lines = (text || '').split(/\r?\n/);
    const at = lines.findIndex((l) => /^## MCP routing\s*$/.test(l));
    if (at === -1) return null;
    const rows: string[] = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const l = lines[i] as string;
        if (/^## /.test(l)) break;
        if (/^- /.test(l)) rows.push(l.trim());
        else if (rows.length && /^[ \t]+\S/.test(l)) rows[rows.length - 1] += ` ${l.trim()}`;
    }
    return rows;
}

// The copy target in the agents reference is the ONE home of the doc's shape, SKILL.md's of the rule's: the body of the first
// markdown fence after the marker, or null.
export function copyTarget(skillText: string | null): string | null
{
    const lines = (skillText || '').split(/\r?\n/);
    const marker = lines.findIndex((l) => /COPY TARGET/.test(l));
    const open = marker === -1 ? -1 : lines.findIndex((l, i) => i > marker && /^```markdown\s*$/.test(l));
    const close = open === -1 ? -1 : lines.findIndex((l, i) => i > open && /^```\s*$/.test(l));
    return close === -1 ? null : lines.slice(open + 1, close).join('\n');
}

export function sectionsChanged(live: string, composed: string): string
{
    const a = sectionsOf(withoutCaptured(normalize(live)));
    const b = sectionsOf(withoutCaptured(composed));
    return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).join(' | ') || '(whitespace only)';
}
