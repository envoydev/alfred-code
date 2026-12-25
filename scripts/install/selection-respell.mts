// The generated rules, and the re-spelling of renamed names in a project's files.
import fs from 'node:fs';
import path from 'node:path';
import { respellKeys, ownFileRef, respellTargets } from './docs.mts';
import type { Logger } from './plugins-command.mts';
import { INSTRUCTION_FILES } from './seeds-constants.mts';
import type { Keys } from './docs.mts';
import { GENERATED_FILES, LEGACY_GENERATED, AWARENESS_SUCCEEDS } from './selection-constants.mts';
import { escapeRegExp } from './selection-lines.mts';
import type { Renamed, PlanRow, Dirent } from './selection-types.mts';

// The awareness docs an update re-spells beside the generated rules: the capture writes them, so they name the stack's
// own skills and docs root too - the run book under either name (the 2026-10-29 split renamed it), never the user's own
// USER-AWARENESS.md, which the stack never writes. `agentsOnly`: the inventory alone, which names the seats.
const AWARENESS_DOCS = ['AGENTS-AWARENESS.md', 'PROJECT-INFO-AWARENESS.md', 'RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md', // the run book's legacy name
    'RESOURCES-AWARENESS.md', 'RELATED-PROJECTS-AWARENESS.md'];
export function awarenessDocs(projectRoot: string, docsPath: string | null | undefined, { agentsOnly = false }: { agentsOnly?: boolean | undefined } = {}): string[]
{
    if (!docsPath) return [];
    const dir = path.resolve(projectRoot, String(docsPath), 'awareness');
    return (agentsOnly ? ['AGENTS-AWARENESS.md'] : AWARENESS_DOCS)
        .map((n) => path.join(dir, n)).filter((p) => fs.existsSync(p));
}

// The instruction files a project may hold - a seed of the stack's only while its ledger row still matches, else the
// project's own.
export const instructionFiles = (projectRoot: string): string[] => INSTRUCTION_FILES.map((r) => path.join(projectRoot, ...r.split('/')));

// The rules a capture GENERATED into the project (GENERATED_RULES, an alfred-project-* one an update has not moved yet,
// project-code-style) - never a catalog rule, never one of the project's own.
export function generatedRules(projectRoot: string): string[]
{
    const rules = path.join(projectRoot, '.claude', 'rules');
    try { return fs.readdirSync(rules).filter((f) => f.endsWith('.md') && GENERATED_FILES.has(f.slice(0, -3))).sort().map((f) => path.join(rules, f)); }
    catch { return []; }
}

// 2.1.6: the generated rules dropped the `baseline-` prefix; 2026-10-13 they took the names in GENERATED_RULES. Their
// captures never re-run by themselves, so an existing `alfred-project-<key>.md` or `baseline-project-<key>.md` MOVES to
// its current name with its content kept (a rename of the file, never a copy or a rewrite). Only the names the stack
// ever generated: a project's own `alfred-project-notes.md` is no file of ours. A file already there under the new name
// is a newer capture and wins; the old one stays and is named, since two of them would both load.
export function moveGeneratedRules({ projectRoot, log = () => {}, note = () => {} }: { projectRoot: string; log?: Logger | undefined; note?: Logger | undefined }): number
{
    const rules = path.join(projectRoot, '.claude', 'rules');
    let moved = 0;
    for (const [old, now] of LEGACY_GENERATED)
    {
        const from = path.join(rules, `${old}.md`);
        const to = path.join(rules, `${now}.md`);
        if (!fs.existsSync(from)) continue;
        if (fs.existsSync(to))
        {
            // A capture already wrote the new name: the old file is what it superseded when it is byte-identical or no newer.
            let superseded = false;
            try { superseded = fs.readFileSync(from).equals(fs.readFileSync(to)) || fs.statSync(from).mtimeMs <= fs.statSync(to).mtimeMs; } catch { /* unreadable: keep and warn */ }
            if (!superseded) { log(`  !! .claude/rules/${old}.md is newer than ${now}.md and differs - both load; merge what you need, then remove the old one`); continue; }
            try { fs.rmSync(from); log(`  removed: rule ${old}.md - superseded by the ${now}.md already there`); }
            catch (err) { note(`.claude/rules/${old}.md is superseded by ${now}.md but could not be removed (${(err as Error).message}) - remove it by hand`); }
            continue;
        }
        try { fs.renameSync(from, to); moved += 1; log(`  moved: rule ${old}.md -> ${now}.md (content kept)`); }
        catch (err) { note(`.claude/rules/${old}.md could not be moved to ${now}.md (${(err as Error).message}) - rename it by hand`); }
    }
    return moved;
}

// M11: a capture bakes the LITERAL docs root into its generated pointer rule (a rule cannot resolve a
// setting at load), so a data move that carried the docs from `from` to `to` re-stamps each of them, as the
// installer re-stamps alfred-docs-root. Only the root as a whole path segment is replaced (`.alfred/docs`
// never inside `.alfred/docs-old` or `x/.alfred/docs`); a rule naming it nowhere is left as it is.
export function respellDocsRoot({ projectRoot, from, to, log = () => {}, note = () => {} }: { projectRoot: string; from: string | null | undefined; to: string | null | undefined; log?: Logger | undefined; note?: Logger | undefined }): number
{
    if (!from || !to || from === to) return 0;
    const re = new RegExp(`(?<![A-Za-z0-9_./-])${escapeRegExp(from)}(?![A-Za-z0-9_.-])`, 'g');
    // The awareness rule's @ imports reach the root from .claude/rules/ (`@../../<root>/...`), so the root there sits
    // after a slash the pattern above refuses; it takes the import spelling of the new root (the capture script's
    // awarenessImport).
    const importRe = new RegExp(`^@\\.\\./\\.\\./${escapeRegExp(from)}(?=/)`, 'gm');
    const importOf = (root: string): string => (/^(?:\/|[A-Za-z]:\/|~\/)/.test(String(root).replace(/\\/g, '/')) ? '' : '../../') + root;
    const done: string[] = [];
    // The inventory doc moved with the docs, so it is read at the new root; its routing rows name the old one.
    for (const file of [...generatedRules(projectRoot), ...awarenessDocs(projectRoot, to, { agentsOnly: true })])
    {
        let text: string;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const out = text.replace(re, to).replace(importRe, () => `@${importOf(to)}`);
        if (out === text) continue;
        try { fs.writeFileSync(file, out); done.push(path.basename(file)); }
        catch (err) { note(`${path.basename(file)} still names the docs root ${from} and could not be re-stamped (${(err as Error).message}) - re-run its capture`); }
    }
    if (done.length) log(`  docs root: ${done.length} generated rule(s) re-stamped: ${from} -> ${to} (${done.join(', ')})`);
    return done.length;
}

// The old -> new pairs and the patterns both re-spellings read: `re` for a file the stack wrote, and the narrower
// `nameRe` for the project's own instruction file. Null when no rename applies. A retired MCP server's old names are
// no pair: no successor ships (2.10.1), and an old tool name in a file may be a server the user added back.
function respellPatterns(renamed: Renamed | null | undefined)
{
    // A rule is named in a seeded AGENTS.md by its path (`.claude/rules/baseline-git.md`), so its pairs are the
    // file names without the extension; the four generated pointers moved by moveGeneratedRules follow the same way.
    const rules: Record<string, string> = Object.fromEntries(Object.entries((renamed && renamed.rules) || {}).map(([o, n]) => [o.replace(/\.md$/, ''), n.replace(/\.md$/, '')]));
    // An old generated name takes its successor's final name: `alfred-project-agent-capabilities` -> `alfred-awareness`.
    const generated: Record<string, string> = Object.fromEntries([...LEGACY_GENERATED.map(([o, n]) => [o, AWARENESS_SUCCEEDS[n] || n]), ...Object.entries(AWARENESS_SUCCEEDS)]);
    const pairs: Record<string, string> = { ...((renamed && renamed.skills) || {}), ...((renamed && renamed.agents) || {}), ...rules, ...generated };
    const olds = Object.keys(pairs).sort((a, b) => b.length - a.length);
    if (!olds.length) return null;
    const re = new RegExp(`(?<![A-Za-z0-9_-])(${olds.map(escapeRegExp).join('|')})(?![A-Za-z0-9_-])`, 'g');
    // The project's own file: a name inside a path (`scripts/<name>.sh`) or a backticked word is no hit.
    const nameRe = new RegExp(`(?<![A-Za-z0-9_.-])(?<![A-Za-z0-9_.-]/)(${olds.map(escapeRegExp).join('|')})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, 'g');
    // A MERGE's old name (spec 5.3, 2026-10-29: the three quality captures in capture-quality) standing as a command - a
    // `/` right before it, that `/` at a line start or after whitespace, a backtick, a quote or `(`, and no `/` after the
    // name - takes its part's topic word, so `/<old capture> src` still runs that part; a path or a plain mention
    // takes the bare new name. `swap` is the replace callback both re-spellings use.
    const topicOf = { ...((renamed && renamed.topics) || {}) };
    const swap = (old: string, _name: string, at: number, text: string): string =>
    {
        if (!Object.hasOwn(topicOf, old) || text[at - 1] !== '/' || text[at + old.length] === '/') return pairs[old] as string;
        return at < 2 || /[\s`'"(]/.test(text[at - 2] as string) ? `${pairs[old]} ${topicOf[old]}` : pairs[old] as string;
    };
    return { pairs, re, nameRe, topicOf, swap };
}

// audit 2026-10-11, session 5e550051: the installer only NAMES an old stack name in the project's own instruction file
// (`!! <file> is yours ...`), and update's step 6 then spliced it by hand with no diff shown. This is that edit as a
// plan: every line the narrow patterns hit, before and after, so the ask quotes it as its diff and `apply` writes
// exactly those lines - the same hits the `!!` line counted, nothing else. A line ending (`\r`) and every other
// line are kept byte for byte.
// `keys` (docs.mts KEY_RENAMES rows whose move is complete) plan the section refs in `keyFiles` too - a file the stack does not
// own that names a renamed doc's section, read the way the update's !! line read it (a folder-qualified spelling or a bare
// key after a `/` is another file's path, never a hit). Name and key changes on one line make one row.
export function respellOwnPlan({ projectRoot, renamed, files = null, keys = [], keyFiles = null }: { projectRoot: string; renamed?: Renamed | null | undefined; files?: string[] | null | undefined; keys?: Keys | undefined; keyFiles?: string[] | null | undefined }): PlanRow[]
{
    const p = respellPatterns(renamed);
    const plan: PlanRow[] = [];
    const nameFiles = p ? files || instructionFiles(projectRoot) : [];
    const keyed = keys.length ? keyFiles || instructionFiles(projectRoot) : [];
    for (const file of [...new Set([...nameFiles, ...keyed])])
    {
        let text: string;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const rel = path.relative(projectRoot, file).split(path.sep).join('/');
        const lines = text.split('\n');
        lines.forEach((before, i) =>
        {
            const names: [string, string][] = [];
            let after = p && nameFiles.includes(file) ? before.replace(p.nameRe, (old, name, at, text) => { const to = p.swap(old, name, at, text); names.push([old, to]); return to; }) : before;
            if (keyed.includes(file))
                for (const [key, homes] of keys)
                {
                    const next = respellKeys(after, [[key, homes]], 'awareness', { strict: true, refsOnly: true, keep: ownFileRef(projectRoot, file) });
                    if (next !== after) { names.push([(homes[0] as [string, string])[1], key]); after = next; }
                }
            if (after !== before) plan.push({ file: rel, line: i + 1, before, after, names });
        });
    }
    return plan;
}

// The files a section-key respell names and never rewrites: the project's AGENTS.md / CLAUDE.md and every .md under the
// docs root that is no domain doc, generated rule or branch version the update rewrites itself (docs.mts respellTargets) -
// a plan, the work folders, the user's own USER-AWARENESS.md.
export function foreignRefFiles(projectRoot: string, docsBase: string): string[]
{
    const own = new Set(respellTargets(docsBase));
    const out: string[] = [];
    const walk = (dir: string) =>
    {
        let entries: Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
        {
            const at = path.join(dir, e.name);
            if (e.isDirectory()) { if (!(dir === docsBase && e.name === '.branches')) walk(at); }
            else if (e.isFile() && e.name.endsWith('.md') && !own.has(at)) out.push(at);
        }
    };
    walk(docsBase);
    return [...instructionFiles(projectRoot), ...out];
}

export function respellOwnApply({ projectRoot, plan }: { projectRoot: string; plan: PlanRow[] }): { file: string; lines: number; stale: number[] }[]
{
    const byFile = new Map<string, PlanRow[]>();
    for (const row of plan) byFile.set(row.file, [...(byFile.get(row.file) || []), row]);
    const done: { file: string; lines: number; stale: number[] }[] = [];
    for (const [rel, rows] of byFile)
    {
        const file = path.join(projectRoot, ...rel.split('/'));
        const lines = fs.readFileSync(file, 'utf8').split('\n');
        // A line that no longer reads as planned (edited since the dry run) is left alone and named.
        const stale = rows.filter((r) => lines[r.line - 1] !== r.before);
        for (const r of rows) if (lines[r.line - 1] === r.before) lines[r.line - 1] = r.after;
        fs.writeFileSync(file, lines.join('\n'));
        done.push({ file: rel, lines: rows.length - stale.length, stale: stale.map((r) => r.line) });
    }
    return done;
}

// R128 (Task 22 fix round 1): the names the stack itself wrote into a project - its seeded AGENTS.md
// and the generated rules (GENERATED_RULES, `project-code-style.md`) - follow a rename, so no
// session reads a command that no longer exists. Every run, on disk: each old skill or seat name is
// re-spelled as a whole token, longest first, never inside a longer name - so a file name that embeds
// one (`alfred-related-context.md`) stays. Only the stack's own files are rewritten - the generated rules and
// a seed the ledger still holds; the user's own AGENTS.md / CLAUDE.md is named, never touched. The per-file line
// says how many, and a second run finds nothing.
// `owned(rel)` says an instruction file is the stack's own seed (the ledger still holds it at its hash); every
// other AGENTS.md / CLAUDE.md is the project's, so an old name in it is only named, never rewritten. `onWrite(rel)`
// hears each owned instruction file this run rewrote, so the ledger keeps it.
export function respellRenamed({ projectRoot, renamed, docsPath = '', owned = () => false, onWrite = () => {}, log = () => {}, note = () => {} }: { projectRoot: string; renamed?: Renamed | null | undefined; docsPath?: string | undefined; owned?: ((name: string) => boolean) | undefined; onWrite?: ((name: string) => void) | undefined; log?: Logger | undefined; note?: Logger | undefined }): number
{
    const patterns = respellPatterns(renamed);
    if (!patterns) return 0;
    const { re, nameRe, swap } = patterns;
    const rel = (file: string): string => path.relative(projectRoot, file).split(path.sep).join('/');
    const instructions = instructionFiles(projectRoot);
    let total = 0;
    // removed as a superseded rule, never re-spelled (spec 2026-10-29 5 step 7)
    const kept = generatedRules(projectRoot).filter((file) => path.basename(file) !== 'alfred-architecture.md'); // the retired marker
    for (const file of [...instructions, ...kept, ...awarenessDocs(projectRoot, docsPath)])
    {
        let text: string;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const name = rel(file);
        if (instructions.includes(file) && !owned(name))
        {
            const hits = [...new Set([...text.matchAll(nameRe)].map((m) => m[0]))];
            if (hits.length) log(`  !! ${name} is yours and names ${hits.length} old stack name(s) (${hits.slice(0, 5).join(', ')}${hits.length > 5 ? ', ...' : ''}) - /alfred-code:update shows each line and re-spells it on your yes (update-preflight.js --respell)`);
            continue;
        }
        let n = 0;
        const out = text.replace(re, (...hit: [string, string, number, string]) => { n += 1; return swap(...hit); });
        if (!n) continue;
        try { fs.writeFileSync(file, out); }
        catch (err) { note(`${name} names ${n} old skill or seat name(s) and could not be re-spelled (${(err as Error).message})`); continue; }
        if (instructions.includes(file)) onWrite(name);
        total += n;
        log(`  renamed: ${name} - ${n} old skill or seat name(s) re-spelled to the new names`);
    }
    return total;
}

// THE ROSTER'S SEAT SPELLING. The generated capabilities rule names each seat as it resolves, and flows dispatch a
// seat exactly as that roster spells it. The seats left the core plugin: each picked seat is a library copy linked as
// `.claude/agents/<name>`, so its name is bare and `<core>:<seat>` resolves to nothing. A roster written while the
// core carried the seats - `<core>:<seat>` in its `## Subagent seats` list - is re-spelled bare; another plugin's
// seat keeps the prefix it answers to, and every line that is not a plain name list is left as written.
export function respellRosterSeats({ projectRoot, core, docsPath = '', log = () => {}, note = () => {} }: { projectRoot: string; core: string; docsPath?: string | undefined; log?: Logger | undefined; note?: Logger | undefined }): number
{
    // The inventory doc since 2026-10-16; the rule it replaced while an update has not moved it yet.
    const file = awarenessDocs(projectRoot, docsPath, { agentsOnly: true })[0] || path.join(projectRoot, '.claude', 'rules', 'alfred-agent-awareness.md');
    const shown = path.relative(projectRoot, file).split(path.sep).join('/');
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return 0; }
    const lines = text.split('\n');
    let inSeats = false;
    let changed = 0;
    for (let i = 0; i < lines.length; i += 1)
    {
        const current = lines[i] as string;
        if (/^## /.test(current)) { inSeats = /^## Subagent seats\s*$/.test(current); continue; }
        if (!inSeats || !current.trim()) continue;
        const names = current.split(',').map((t) => t.trim());
        if (!names.every((t) => /^[A-Za-z0-9_-]+(:[A-Za-z0-9_-]+)?$/.test(t))) continue;
        const spelled = names.map((t) => (t.startsWith(`${core}:`) ? t.slice(core.length + 1) : t));
        const out = [...new Set(spelled)].join(', ');
        if (out === names.join(', ')) continue;
        changed += spelled.filter((t, n) => t !== names[n]).length || 1;
        lines[i] = out;
    }
    if (!changed) return 0;
    try { fs.writeFileSync(file, lines.join('\n')); }
    catch (err) { note(`${shown} names ${changed} seat(s) under the old ${core}:<seat> spelling and could not be re-spelled (${(err as Error).message}) - re-run /capture-awareness`); return 0; }
    log(`  roster: ${shown} - ${changed} seat name(s) re-spelled bare, as the linked seats resolve`);
    return changed;
}

// THE DESKTOP ROWS' GUARD CLAIM. The captures of 3.11.0 to 3.28.0 stamped 'no guard' into the inventory's two desktop rows,
// though `guard-web-command.js`, where the project installs it, judges part of both calls (downloaded, pasted and encoded
// code). Only a capture rewrites that doc, so an update swaps the phrase for the one the capture's routing map
// (`references/agents.md`) holds now. A phrase the user reworded, any other line and the line ends stay as written, and a
// second run finds nothing.
const DESKTOP_CALLS: readonly (readonly [string, string])[] = [
    ['- `windows-desktop` - ', '`App`\'s `launch_executable` mode starts any program'],
    ['- `macos-desktop` - ', '`Shell` runs any command'],
];
// A temp file beside the doc, then a rename over it: a write that fails midway keeps the old doc. A link is written
// through to its real file, and the file keeps its mode. A read-only file is the user's mark: a rename would get round it.
function replaceFile(file: string, bytes: Buffer): void
{
    const target = fs.realpathSync(file);
    fs.accessSync(target, fs.constants.W_OK);
    const mode = fs.statSync(target).mode & 0o7777;
    const temp = `${target}.${process.pid}.tmp`;
    const fd = fs.openSync(temp, 'wx', mode); // a temp file already there is not this call's: it stays
    try
    {
        try { fs.writeFileSync(fd, bytes); }
        finally { fs.closeSync(fd); }
        fs.chmodSync(temp, mode); // the open takes the umask
        fs.renameSync(temp, target);
    }
    catch (err)
    {
        try { fs.rmSync(temp, { force: true }); } catch { /* the first failure is the one reported */ }
        throw err;
    }
}
export function respellDesktopRows({ projectRoot, docsPath = '', log = () => {}, note = () => {} }: { projectRoot: string; docsPath?: string | undefined; log?: Logger | undefined; note?: Logger | undefined }): number
{
    const file = awarenessDocs(projectRoot, docsPath, { agentsOnly: true })[0];
    if (!file) return 0;
    const shown = path.relative(projectRoot, file).split(path.sep).join('/');
    let changed = 0;
    let inRouting = false;
    let fence = '';
    try
    {
        // latin1 maps each byte to one character, so a byte that is not UTF-8 survives the round trip; the phrases are ASCII
        const out = fs.readFileSync(file, 'latin1').split('\n').map((line) =>
        {
            // a fenced block is quoted text; its closer is as long as the opener and carries no info string
            const [, mark, info] = /^\s*(`{3,}|~{3,})([\s\S]*)$/.exec(line) ?? [];
            if (fence) { if (mark?.startsWith(fence) && !info?.trim()) fence = ''; return line; }
            if (mark) { fence = mark; return line; }
            if (/^## /.test(line)) inRouting = /^## MCP routing\s*$/.test(line);
            const call = inRouting && DESKTOP_CALLS.find(([row]) => line.startsWith(row))?.[1];
            if (!call) return line;
            const now = line.replaceAll(`${call} with no guard in front of it - only on the user's ask`, () => `${call} with at most the web-command guard in front of it - only on the user's ask`);
            if (now !== line) changed += 1;
            return now;
        });
        if (!changed) return 0;
        replaceFile(file, Buffer.from(out.join('\n'), 'latin1'));
    }
    catch (err) { note(`${shown} may still say that no guard judges the desktop servers' calls and could not be updated (${(err as Error).message}) - re-run /capture-awareness`); return 0; }
    log(`  desktop rows: ${shown} - ${changed} row(s) now name the web-command guard`);
    return changed;
}
