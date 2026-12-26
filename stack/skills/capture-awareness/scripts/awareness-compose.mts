// awareness-compose.mts - the inventory doc composed from its copy target, and a composed doc judged line by line. Nothing here touches the file system.
import type { Facts, FreshPlugins, VerifyRow } from './awareness-types.mts';
import { REQUIRED_HEADINGS } from './awareness-constants.mts';
import { UNRESOLVED_SLOT } from './awareness-source-constants.mts';
import { mcpRowsOf, normalize, policyBlock } from './awareness-doc-text.mts';
import { pluginEntries } from './awareness-listings.mts';

// --write fills the copy target's slots from the inventory's own lines, so no row, count or sentence passes through the
// model (audit 2026-10-10, session 5e550046: the read-template, compose, compare and write turns copied script lines by
// hand for ~60% of the run's context tokens).
// `left` is a slot no line of the inventory fills, or null.
export function composeDoc(template: string, facts: Facts): { text: string; left: string | null }
{
    const fill = (text: string, re: RegExp, value: string) => text.replace(re, () => value);
    let text = fill(template, /^Captured: <[^>\n]*>$/m, `Captured: ${facts.captured}`);
    text = fill(text, /^<the script's `\/name - clause` rows[^\n]*>$/m, facts.orchestrationRows.join('\n') || 'none');
    // The seats slot runs over two lines and names `<plugin>:<seat>` inside it, so it ends at the first `>` closing a line.
    text = fill(text, /^<the script's SEATS name line[\s\S]*?>$/m, facts.seatsLine);
    text = fill(text, /^<the script's `MCP ROUTING rows` block[^\n]*>$/m, facts.routingRows.join('\n') || 'none');
    text = facts.pluginsLine === null
        ? fill(text, /\n*^## Plugins\n<the script's PLUGINS name line[^\n]*>$/m, '')
        : fill(text, /^<the script's PLUGINS name line[^\n]*>$/m, facts.pluginsLine);
    text = text.split('<docs-path>').join(facts.docs);
    const left = /^<the script's[^\n]*/m.exec(text);
    return { text: normalize(`${text}\n`), left: left ? left[0] : null };
}


// The stamped usage policy against the skill's own: its stamp, then its text with the docs root put back.
function policyRows(text: string, reference: string | null, docs: string): VerifyRow[]
{
    const skill = policyBlock(reference);
    const own = policyBlock(text);
    const back = own.lines.map((l) => l.split(docs).join('<docs-path>'));
    const diffAt = skill.lines.findIndex((l, i) => back[i] !== l);
    const same = diffAt === -1 && back.length === skill.lines.length;
    return [
        { label: 'policy-rev', ok: !!(own.rev && skill.rev && own.rev === skill.rev),
            detail: own.rev ? `${own.rev} vs the skill's ${skill.rev || 'none'}` : 'no `<!-- policy-rev: ... -->` line - the stamped block was not copied with it' },
        { label: 'policy block', ok: same,
            detail: same ? `${back.length} lines, verbatim from the skill (\`<docs-path>\` resolved to ${docs})`
                : `differs from the skill at line ${diffAt === -1 ? back.length + 1 : diffAt + 1} of the block - it ships VERBATIM, re-copy it` },
    ];
}

function mcpRow(text: string): VerifyRow
{
    const rows = mcpRowsOf(text);
    if (rows === null) return { label: 'mcp rows', ok: false, detail: 'no `## MCP routing` section' };
    const bad = rows.filter((r) => !/first call:/.test(r));
    return { label: 'mcp rows', ok: bad.length === 0,
        detail: bad.length ? `${bad.length} of ${rows.length} carry no 'first call:' - ${bad.map((r) => (/^- `([^`]+)`/.exec(r) || [, r.slice(0, 40)])[1]).join(', ')}`
            : `${rows.length} of ${rows.length} carry their 'first call:' line` };
}

// The doc's Plugins line, or null where it has no Plugins section.
export const pluginsLineOf = (text: string): string | null => (/^## Plugins\r?\n([^\r\n]*)/m.exec(text) || [])[1] ?? null;

// The Plugins line against a fresh probe (5e550022: the rule said `csharp-lsp (enabled)` while the CLI listed every row
// disabled, and VERIFY passed). With no CLI to ask there is nothing to compare.
function pluginsRow(line: string, fresh: FreshPlugins): VerifyRow
{
    if (!fresh.ok) return { label: 'plugins', ok: true, detail: `not compared - ${fresh.reason}` };
    const said = pluginEntries(line);
    const now = pluginEntries(fresh.line);
    const off = [...new Set([...said.keys(), ...now.keys()])].sort()
        .filter((n) => said.get(n) !== now.get(n)).map((n) => `${n}: rule ${said.get(n) || 'absent'}, now ${now.get(n) || 'absent'}`);
    return { label: 'plugins', ok: off.length === 0,
        detail: off.length ? `the Plugins line contradicts a fresh \`claude plugin list\` - ${off.join('; ')}; re-run with --write --refresh`
            : `${now.size} plugin(s), as a fresh \`claude plugin list\` reads them` };
}

// The report rows of a doc that holds text. `fresh` is null where the doc has no Plugins section to check.
export function verifyRows(text: string, { reference, docs, fresh }: { reference: string | null; docs: string; fresh: FreshPlugins | null }): VerifyRow[]
{
    const fenced = /^---\r?\n/.test(text);
    const missing = REQUIRED_HEADINGS.filter((h) => !new RegExp(`^${h}`, 'm').test(text));
    const left = [...new Set([...text.matchAll(UNRESOLVED_SLOT)].map((m) => m[0]))];
    const line = pluginsLineOf(text);
    return [
        { label: 'frontmatter', ok: !fenced, detail: fenced ? 'present - the doc is imported whole, so a frontmatter block reaches every session as text' : 'none, as an imported doc needs' },
        ...policyRows(text, reference, docs),
        { label: 'headings', ok: missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : `${REQUIRED_HEADINGS.length} inventory sections present (Plugins is optional - omitted when the CLI probe failed)` },
        { label: 'slots', ok: left.length === 0, detail: left.length ? `unresolved ${left.join(', ')} - re-paste the script's rows, which carry this project's literal values` : 'none left unfilled' },
        mcpRow(text),
        ...(line !== null && fresh ? [pluginsRow(line, fresh)] : []),
    ];
}
