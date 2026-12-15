// The ask-template checks, the plugin component and invocation flag checks, the stack HTML reader and the page-script and seat-pin checks.
import { spawnSync } from 'child_process';   // `node --check` only - node is process.execPath, never a batch file (R105)
import fs from 'fs';
import * as yaml from 'js-yaml';
import path from 'path';
import { type FsLike, type DirentLike, type FsDirLike, type AskFile, type HtmlRows, type SeatPin, ROOT, STACK_HTML, AGENTS_DIR, PLUGIN_MARKETPLACE_URLS, ASK_FLOW_TEMPLATES, SETUP_ASK_TEMPLATES, STOP_HOOK } from './constants.mts';
import { errorMessage, isObject } from './checks-1.mts';

// Every command file a commands folder holds: the `.md` files at its top and ONE folder down (a sub-folder is one more
// `:` segment of the typed name - `mode/scoring.md` is /alfred-code:mode:scoring), as sorted paths relative to `dir`
// with forward slashes. The manifest lists the folder, so this walk is the one list of the commands.
export function commandFiles(dir: string, fsLike: FsDirLike = fs): string[]
{
    const out: string[] = [];
    let entries: DirentLike[] = [];
    try { entries = fsLike.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries)
    {
        if (e.isFile() && e.name.endsWith('.md')) out.push(e.name);
        else if (e.isDirectory())
        {
            let inner: DirentLike[] = [];
            try { inner = fsLike.readdirSync(path.join(dir, e.name), { withFileTypes: true }); } catch { inner = []; }
            for (const f of inner) if (f.isFile() && f.name.endsWith('.md')) out.push(`${e.name}/${f.name}`);
        }
    }
    return out.sort();
}
// The setup-plugin files that carry ask templates, read from `root` (the repo, or a fixture).
export function setupAskFiles(root: string, fsLike: FsLike & FsDirLike = fs): AskFile[]
{
    const files: AskFile[] = [];
    for (const rel of Object.keys(SETUP_ASK_TEMPLATES))
    {
        const full = path.join(root, rel);
        if (fsLike.existsSync(full)) files.push({ skill: 'setup-plugin', file: rel, text: fsLike.readFileSync(full, 'utf8') });
    }
    for (const dir of ['references', 'commands'])
    {
        const d = path.join(root, 'setup-plugin', dir);
        if (!fsLike.existsSync(d)) continue;
        for (const f of dir === 'commands' ? commandFiles(d, fsLike) : fsLike.readdirSync(d))
        {
            const rel = `setup-plugin/${dir}/${f}`;
            if (f.endsWith('.md') && !files.some((x) => x.file === rel)) files.push({ skill: 'setup-plugin', file: rel, text: fsLike.readFileSync(path.join(d, f), 'utf8') });
        }
    }
    return files;
}
// A reference init reads with ONE `cat` is held at its size: init-install.md passed the Bash output cap (2026-10-27), so
// a new screen-B call went into a reference of its own, and growing this file again would cut its tail off that read.
const SETUP_SIZE_PINS = { 'setup-plugin/references/init-install.md': 30491 };
export function lintSetupAskPresence(files: AskFile[]): string[]
{
    const findings: string[] = [];
    for (const [rel, max] of Object.entries(SETUP_SIZE_PINS))
    {
        const f = files.find((x) => x.file === rel);
        const bytes = f ? Buffer.byteLength(f.text, 'utf8') : 0;
        if (bytes > max) findings.push(`${rel.split('/').pop()} is ${bytes} bytes, past its pin of ${max} - init reads it in one cat; trim it, or move the new part into a reference of its own`);
    }
    for (const [rel, pinned] of Object.entries(SETUP_ASK_TEMPLATES))
    {
        const f = files.find((x) => x.file === rel);
        const n = f ? [...f.text.matchAll(/^[ \t]*```ask[ \t]*$/gm)].length : 0;
        if (n !== pinned) findings.push(`${rel}: carries ${n} \`ask\` template(s), pinned at ${pinned} - `
            + (n < pinned ? 'a layer ask went back to prose (check 61)' : 'a new ask raises the pin in SETUP_ASK_TEMPLATES (check 61)'));
    }
    return findings;
}
// A label is the text between `- '` and the LAST quote before ` - `, so an apostrophe inside it ('Hold - don't commit')
// stays in the label; an option with no why ends at its closing quote.
const askLabel = (line: string): string => { const m = line.match(/^- '(.*)' - /) || line.match(/^- '(.*)'\s*$/); return m ? (m[1] ?? '') : ''; };
export function hookOtherRe(file = STOP_HOOK, fsLike: FsLike = fs): RegExp | null
{
    try
    {
        const m = /^const OTHER_RE = \/(.+)\/([a-z]*);\s*$/m.exec(fsLike.readFileSync(file, 'utf8'));
        return m ? new RegExp((m[1] ?? ''), m[2]) : null;
    }
    catch { return null; }
}
export function lintAskTemplates(files: AskFile[], otherRe: RegExp | null = hookOtherRe()): string[]
{
    const findings: string[] = [];
    if (!otherRe) findings.push(`stack/hooks/guard-stop-contract-command.mts: no one-line \`const OTHER_RE = /.../;\` for check 61 to read - the ask templates' type-into-Other check cannot run`);
    for (const { file, text } of files)
    {
        // A template may sit indented inside a numbered step; its lines are read without that indent.
        for (const m of String(text).matchAll(/^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm))
        {
            const lines = (m[1] ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
            const question = lines[0] || '';
            const options = lines.filter((l) => /^- '/.test(l));
            const where = `${file}: the ask '${question.slice(0, 60)}'`;
            if (!question || /^- '/.test(question)) findings.push(`${where} opens with no question line - the first line is the question`);
            if (options.length < 2) findings.push(`${where} has fewer than two options - an ask with one option is a statement`);
            const marks = options.map((l, i) => (/\(Recommended\)$/.test(askLabel(l)) ? i : -1)).filter((i) => i >= 0);
            if (marks.length === 0) findings.push(`${where} has no option marked '(Recommended)' - mark exactly one, the move this stop's rule recommends`);
            else if (marks.length > 1) findings.push(`${where} has ${marks.length} options marked '(Recommended)' - exactly one carries the mark`);
            else if (marks[0] !== 0) findings.push(`${where}: the '(Recommended)' option is listed ${(marks[0] ?? 0) + 1}${['st', 'nd', 'rd'][marks[0] ?? 0] || 'th'} - list it first, where the approver's pick lands`);
            // the hook reads `${label} ${description}`; the template line carries both
            for (const l of otherRe ? options : [])
            {
                const label = askLabel(l);
                const why = l.slice(`- '${label}'`.length).replace(/^\s*-\s*/, '');
                if (otherRe?.test(`${label} ${why}`)) findings.push(`${where}: the option '${label}' tells the user to type into Other - a picked option returns only its label, so the stop contract denies the ask (guard-stop-contract-command.mts OTHER_RE); make it a label-only pick and ask for the detail in plain text after it`);
            }
        }
    }
    return findings;
}
// `texts` maps each flow skill to its SKILL.md text (undefined when the file is missing).
export function lintFlowAskPresence(texts: Record<string, string | undefined>): string[]
{
    const findings: string[] = [];
    for (const [d, pinned] of Object.entries(ASK_FLOW_TEMPLATES))
    {
        const n = [...String(texts[d] || '').matchAll(/^[ \t]*```ask[ \t]*$/gm)].length;
        if (n !== pinned) findings.push(`stack/skills/${d}/SKILL.md: carries ${n} \`ask\` template(s), pinned at ${pinned} - `
            + (n < pinned ? 'a stop went back to prose (check 61)' : 'a new stop raises the pin in ASK_FLOW_TEMPLATES (check 61)'));
    }
    return findings;
}

// 42. A plugin manifest that ENUMERATES a component directory owns two lists that must say the same
// thing. Claude Code loads exactly what the array names, so a file added to `commands/` and not to
// the array ships DEAD - it is in the package, downloaded by every install, and invisible to the
// user - while an array row whose file is gone fails the plugin's load. Neither is visible from
// either list alone, and the package has no test that would notice. A field the manifest leaves out
// is the default directory scan and has nothing to reconcile, so it is skipped rather than flagged.
// COMMANDS are the exception (2026-11-12): the manifest lists the FOLDER, which Claude Code scans a sub-folder deep,
// so no list can fall behind - and a listed file would drop its folder segment from the typed name.
export function lintPluginComponents(manifest: Record<string, unknown>, listings: Record<string, string[]>): string[]
{
    const findings: string[] = [];
    const norm = (v: unknown): string => String(v).replace(/^\.\//, '').replace(/\\/g, '/');
    for (const [field, actual] of Object.entries(listings))
    {
        const listed = manifest[field];
        if (!Array.isArray(listed)) continue;
        if (field === 'commands')
        {
            if (listed.length !== 1 || norm(listed[0]) !== 'commands/')
                findings.push("setup-plugin/.claude-plugin/plugin.json `commands` lists files, not the folder - it must be exactly ['./commands/'], so every command file ships and a sub-folder stays a segment of its name");
            continue;
        }
        const declared = new Set(listed.map(norm));
        const onDisk = new Set(actual.map(f => `${field}/${f}`));
        for (const d of [...declared].sort())
        {
            if (!onDisk.has(d)) findings.push(`setup-plugin/.claude-plugin/plugin.json \`${field}\` names '${d}', which is not on disk - the plugin fails to load`);
        }

        for (const a of [...onDisk].sort())
        {
            if (!declared.has(a)) findings.push(`setup-plugin/${a} is not in plugin.json's \`${field}\` array - an enumerated field is the WHOLE list, so this file ships dead in every install`);
        }
    }

    return findings;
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

// Extract the stack HTML's view of the inventory: house skill names,
// third-party repo skill names, plugin names (from plugin-URL skill rows and
// "/plugin install X@" install cells), and MCP server names.
export function parseStackHtml(): HtmlRows
{
    const html = fs.readFileSync(STACK_HTML, 'utf8');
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

// 60. The inventory page builds every table from ONE inline script, so a row string that does not
// parse (an unescaped double quote) leaves the page blank in the browser - and every other check reads
// that script as text. Each inline script goes through `node --check` on stdin; the finding maps the
// parser's line back onto the page. A `src=` script has no body here and is not ours to check.
export function lintPageScripts({ file = 'docs/alfred-code.html', html }: { file?: string; html?: string } = {}): string[]
{
    let text = html;
    if (text === undefined)
    {
        try { text = fs.readFileSync(path.join(ROOT, file), 'utf8'); }
        catch (err) { return [`${file}: unreadable, so its script was not checked (${errorMessage(err)})`]; }
    }
    const out: string[] = [];
    for (const m of text.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
    {
        const r = spawnSync(process.execPath, ['--check', '-'], { input: m[1], encoding: 'utf8' });
        if (r.status === 0) continue;
        const bodyStart = text.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length;
        const at = /^\[stdin\]:(\d+)/m.exec(r.stderr || '');
        const line = at ? bodyStart + Number(at[1]) - 1 : bodyStart;
        const why = ((r.stderr || '').split('\n').find((l) => /Error/.test(l)) || `exit ${r.status}`).trim();
        out.push(`${file}:${line} - its inline script fails node --check (${why}), so the page renders no table`);
    }
    // R139: a row string goes into insertAdjacentHTML unescaped, so a placeholder written raw (`<data root>`, `<id>`,
    // `IOptions<T>`) is parsed as an element and the browser drops it. Inside each string literal of each inline script,
    // a `<name ...>` whose name is no tag the page renders is flagged with its escape.
    const BODY = new Set(['a', 'b', 'br', 'code', 'details', 'div', 'em', 'h2', 'h3', 'hr', 'i', 'kbd', 'li', 'ol', 'p', 'pre', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul']);
    for (const m of text.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
    {
        const bodyAt = (m.index ?? 0) + m[0].indexOf('>') + 1;
        for (const lit of (m[1] ?? '').matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g))
            for (const tag of lit[0].matchAll(/<([A-Za-z][\w-]*)([^<>]*)>/g))
            {
                if (BODY.has((tag[1] ?? '').toLowerCase()) && /^(?:\s+[\w-]+(?:=(?:\\?"[^"]*?\\?"|'[^']*'|[^\s>]+))?)*\s*$/.test(tag[2] ?? '')) continue;
                const line = text.slice(0, bodyAt + (lit.index ?? 0) + (tag.index ?? 0)).split('\n').length;
                const inner = tag[0].slice(1, -1);
                out.push(`${file}:${line} - a row string holds \`${tag[0]}\`, which the browser drops as an element - write &lt;${inner}&gt;`);
            }
    }
    return out;
}

// 60b (2.1.5 M57). The page states each seat's pin twice - the `mdl` badge (text and tier class) and the row's
// 'Pinned <model>/<effort>' - and nothing compared them with the frontmatter: architecture-analyzer read
// 'sonnet · low' for two weeks after its pin moved to medium. A badge in a shape this cannot read is flagged too,
// so a changed markup cannot pass as an empty check.
export function lintHtmlSeatPins(html?: string, pins?: Map<string, SeatPin>): string[]
{
    const page = 'docs/alfred-code.html';
    let text = html;
    if (text === undefined)
    {
        try { text = fs.readFileSync(STACK_HTML, 'utf8'); }
        catch (err) { return [`${page}: unreadable, so its seat pins were not checked (${errorMessage(err)})`]; }
    }
    const pinOf = pins || new Map(fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md')).map((f): [string, SeatPin] =>
    {
        const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(path.join(AGENTS_DIR, f), 'utf8'));
        const loaded = fm ? yaml.load((fm[1] ?? '')) || {} : {};
        const meta: Record<string, unknown> = isObject(loaded) ? loaded : {};
        return [f.slice(0, -3), { model: meta['model'], effort: meta['effort'], maxTurns: meta['maxTurns'] }];
    }));
    const out: string[] = [];
    const badges = [...text.matchAll(/class="agent [^"]*">([a-z0-9-]+)<span class="role">[^<]*<\/span><span class="mdl ([a-z]+)">([^<]*)<\/span>/g)];
    const all = (text.match(/class="mdl /g) || []).length;
    if (badges.length !== all) out.push(`${page}: ${all - badges.length} model badge(s) are not in the seat-badge shape this check reads`);
    for (const [, seat, tier, shown] of badges)
    {
        const pin = pinOf.get(seat ?? '');
        if (!pin) { out.push(`${page}: a model badge names '${seat}', which is no seat in stack/agents`); continue; }
        if (shown !== `${pin.model} · ${pin.effort}`) out.push(`${page}: the model badge for '${seat}' reads '${shown}' but its frontmatter pins ${pin.model} · ${pin.effort}`);
        if (tier !== pin.model) out.push(`${page}: the model badge for '${seat}' carries class 'mdl ${tier}' but the seat runs ${pin.model}`);
    }
    for (const [, seat, model, effort, turns] of text.matchAll(/\["([a-z0-9-]+)", "subagent",[^\n]*?\bPinned (\w+)\/(\w+)(?:, max (\d+) turns)?/g))
    {
        const pin = pinOf.get(seat ?? '');
        if (!pin) { out.push(`${page}: an inventory row names '${seat}', which is no seat in stack/agents`); continue; }
        if (model !== pin.model || effort !== pin.effort) out.push(`${page}: the inventory row for '${seat}' says 'Pinned ${model}/${effort}' but its frontmatter pins ${pin.model}/${pin.effort}`);
        // 2.1.6 M59: the cap is frontmatter too, stated after the pin as ', max <n> turns'.
        const cap = pin.maxTurns === undefined ? null : String(pin.maxTurns);
        if (turns === undefined && cap !== null) out.push(`${page}: the inventory row for '${seat}' shows no turn cap but its frontmatter sets maxTurns: ${cap}`);
        else if (turns !== undefined && turns !== cap) out.push(`${page}: the inventory row for '${seat}' says 'max ${turns} turns' but its frontmatter sets ${cap === null ? 'no maxTurns' : `maxTurns: ${cap}`}`);
    }
    return out;
}
