// The inventory page docs/alfred-code.html: its rows as name sets, its invocation flags and its inline scripts (checks 19 and 60). Pure.
import { PAGE_TAGS, PLUGIN_MARKETPLACE_URLS } from './constants.mts';
import type { HtmlRows, InlineScript } from './types.mts';

// Extract the stack HTML's view of the inventory: house skill names,
// third-party repo skill names, plugin names (from plugin-URL skill rows and
// "/plugin install X@" install cells), and MCP server names.
export function stackHtmlRows(html: string): HtmlRows
{
    const houseBlock = ((html.split('const house = {')[1] ?? '').split('};')[0] ?? '');
    const house = new Set([...houseBlock.matchAll(/\["([a-z0-9-]+)","/g)].map(m => m[1] ?? ''));
    const houseManual = new Set([...houseBlock.matchAll(/\["([a-z0-9-]+)",[^\n]*"manual"\]/g)].map(m => m[1] ?? ''));
    const houseModelOnly = new Set([...houseBlock.matchAll(/\["([a-z0-9-]+)",[^\n]*"model-only"\]/g)].map(m => m[1] ?? ''));

    const repoBlock = ((html.split('const repository = [')[1] ?? '').split('\n];')[0] ?? '');
    const repoSkills = new Set<string>();
    const plugins = new Set<string>();
    for (const m of repoBlock.matchAll(/\["([a-zA-Z0-9:_-]+)","[^"]*","([^"]+)"/g))
    {
        if (PLUGIN_MARKETPLACE_URLS.has((m[2] ?? '')))
        {
            plugins.add(((m[1] ?? '').split(':')[0] ?? ''));
        }
        else
        {
            repoSkills.add((m[1] ?? ''));
        }
    }

    const otherBlock = ((html.split('const otherTools = [')[1] ?? '').split('\n];')[0] ?? '');
    const mcps = new Set<string>();
    for (const m of otherBlock.matchAll(/\["([a-z0-9-]+)", "([^"]+)", "[^"]*", "([^"]*)"/g))
    {
        if ((m[2] ?? '').startsWith('MCP server'))
        {
            mcps.add((m[1] ?? ''));
        }

        const install = (m[3] ?? '').match(/\/plugin install ([a-z0-9-]+)@/);
        if (install)
        {
            plugins.add((install[1] ?? ''));
        }
    }

    const hooksBlock = ((html.split('const hooks = [')[1] ?? '').split('\n];')[0] ?? '');
    const hooks = new Set([...hooksBlock.matchAll(/\["([a-z0-9-]+)"/g)].map(m => m[1] ?? ''));

    return { house, houseManual, houseModelOnly, repoSkills, plugins, mcps, hooks };
}

// Check 19: every disable-model-invocation skill carries the "manual" row flag and every user-invocable: false
// skill the "model-only" one (2.1.6 M128 part 3), and no row claims a state its SKILL.md does not set.
export function lintInvocationFlags(skills: { manual: Set<string>; modelOnly: Set<string> }, html: Pick<HtmlRows, 'houseManual' | 'houseModelOnly'>): string[]
{
    const out: string[] = [];
    const pairs: [string, Set<string>, Set<string>, string][] = [
        ['manual', skills.manual, html.houseManual, 'disable-model-invocation'],
        ['model-only', skills.modelOnly, html.houseModelOnly, 'user-invocable: false'],
    ];
    for (const [word, set, rows, field] of pairs)
    {
        for (const name of set) if (!rows.has(name)) out.push(`alfred-code.html house row for '${name}' misses the "${word}" invocation flag (its SKILL.md sets ${field})`);
        for (const name of rows) if (!set.has(name)) out.push(`alfred-code.html marks '${name}' ${word} but its SKILL.md does not set ${field}`);
    }
    return out;
}

/** Every inline script of a page, with the place its body starts. A `src=` script has no body here and is not ours to check. */
export function inlineScripts(html: string): InlineScript[]
{
    return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
        .map((m) => ({ body: m[1] ?? '', at: m.index + m[0].indexOf('>') + 1 }));
}

// 60. The inventory page builds every table from ONE inline script, so a row string that does not
// parse (an unescaped double quote) leaves the page blank in the browser - and every other check reads
// that script as text. The finding maps the parser's line back onto the page.
export function scriptParseFinding(file: string, html: string, script: InlineScript, checked: { status: number | null; stderr: string }): string
{
    const bodyStart = html.slice(0, script.at).split('\n').length;
    const at = /^\[stdin\]:(\d+)/m.exec(checked.stderr);
    const line = at ? bodyStart + Number(at[1]) - 1 : bodyStart;
    const why = (checked.stderr.split('\n').find((l) => /Error/.test(l)) || `exit ${checked.status}`).trim();
    return `${file}:${line} - its inline script fails node --check (${why}), so the page renders no table`;
}

// R139: a row string goes into insertAdjacentHTML unescaped, so a placeholder written raw (`<data root>`, `<id>`,
// `IOptions<T>`) is parsed as an element and the browser drops it. Inside each string literal of each inline script,
// a `<name ...>` whose name is no tag the page renders is flagged with its escape.
export function rowStringFindings(file: string, html: string): string[]
{
    const out: string[] = [];
    for (const { body, at } of inlineScripts(html))
        for (const literal of body.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g))
            for (const tag of literal[0].matchAll(/<([A-Za-z][\w-]*)([^<>]*)>/g))
            {
                if (PAGE_TAGS.has((tag[1] ?? '').toLowerCase()) && /^(?:\s+[\w-]+(?:=(?:\\?"[^"]*?\\?"|'[^']*'|[^\s>]+))?)*\s*$/.test(tag[2] ?? '')) continue;
                const line = html.slice(0, at + literal.index + tag.index).split('\n').length;
                out.push(`${file}:${line} - a row string holds \`${tag[0]}\`, which the browser drops as an element - write &lt;${tag[0].slice(1, -1)}&gt;`);
            }
    return out;
}
