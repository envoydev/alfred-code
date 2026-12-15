// The docs layer, plans and the usage report: moving a docs folder and keeping its history, the superpowers plans, the usage-report move.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { Log } from './docs-types.mts';

// THE USAGE AUDIT'S FOLDER took a plain name in 2.1.7 (`alfred-code-usage-report/` -> `usage-report/`, the user's
// ruling of 2026-10-06) and left the docs root in 2.8.0 for the data root's `statistics/usage-report/` (machine-local,
// the user's ruling of 2026-10-20) - so the 2.1.6 folder goes straight there; the 2.7.0 one is migrateLayout's. Run AFTER
// the .gitignore step (alfred-code-command.mts ignoreStep), so the data root's file is current. An audit copies whole session
// transcripts (code, file contents, possibly secrets) beside its reports: a folder holding a raw `.jsonl` moves only where
// git keeps it out at the new path (no repository, or the data root's own file), else it stays and one `!!` line names
// the fix. A session folder the new one already holds is never overwritten - it stays at the old name and is named.
export const USAGE_REPORT_OLD = 'alfred-code-usage-report';
const USAGE_REPORT_HOME = ['statistics', 'usage-report'];
export const rawHeld = (from: string, to: string): string => `holds raw session copies and git would not ignore them at ${to}/ - left in place; keep ${to}/ out of git `
    + `(the data root's .gitignore), then re-run /alfred-code:update`;

export function holdsRaw(dir: string): boolean
{
    for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        if (e.isDirectory() ? holdsRaw(path.join(dir, e.name)) : e.name.endsWith('.jsonl')) return true;
    return false;
}

export function rawStaysOut(base: string, folder: string): boolean
{
    const git = (args: string[]) => rt.execCommand('git', ['-C', base, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    try { git(['rev-parse', '--is-inside-work-tree']); }
    catch { return true; }
    try { git(['check-ignore', '-q', '--', `${folder}/session/x.jsonl`]); return true; }
    catch { return false; }
}

// A path git tracks anything under (a `git`-mode root commits the reports) moves with `git mv`, so git sees a
// staged rename and keeps its history; anything else is a plain rename.
export function moveKeepingHistory(base: string, src: string, dst: string): void
{
    const rel = (p: string): string => path.relative(base, p).split(path.sep).join('/');
    const git = (args: string[]) => rt.execCommand('git', ['-C', base, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    let tracked = false;
    try { tracked = String(git(['ls-files', '--', rel(src)])).trim() !== ''; }
    catch { tracked = false; }
    if (tracked)
    {
        try { git(['mv', '--', rel(src), rel(dst)]); return; }
        catch { /* git refused (a conflicted index): the plain rename below still moves it */ }
    }
    fs.renameSync(src, dst);
}

// The same for a file a move takes away: a tracked one goes through `git rm`, so the index records the delete beside the
// staged renames instead of one left unstaged (the 3.5.0 review, M5); anything else, or a refusal, is a plain remove.
export function removeKeepingHistory(file: string): void
{
    const name = path.basename(file);
    const git = (args: string[]) => rt.execCommand('git', ['-C', path.dirname(file), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    let tracked = false;
    try { tracked = String(git(['ls-files', '--', name])).trim() !== ''; }
    catch { tracked = false; }
    if (tracked)
    {
        try { git(['rm', '-q', '--', name]); return; }
        catch { /* git refused (a locked index, local edits): the plain remove below */ }
    }
    fs.rmSync(file);
}

// One folder under the docs root renamed: absent at the new name, the whole folder moves; present there, each entry
// the new folder lacks moves and a clash stays at the old name, named - never overwritten. 'none' | 'moved' | 'merged'.
function moveDocsFolder(base: string, oldName: string, newName: string, label: string, log: Log): 'none' | 'moved' | 'merged'
{
    const from = path.join(base, ...oldName.split('/'));
    const to = path.join(base, ...newName.split('/'));
    try { if (!fs.statSync(from).isDirectory()) return 'none'; }
    catch { return 'none'; }
    if (!fs.existsSync(to))
    {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        moveKeepingHistory(base, from, to);
        log(`  docs migration (${label}): ${oldName}/ -> ${newName}/`);
        return 'moved';
    }
    const kept = [];
    for (const name of fs.readdirSync(from))
    {
        if (fs.existsSync(path.join(to, name))) kept.push(name);
        else moveKeepingHistory(base, path.join(from, name), path.join(to, name));
    }
    if (kept.length)
        log(`  !! docs migration (${label}): ${newName}/ already holds ${kept.join(', ')} - the ${oldName}/ copies are left in place, `
            + 'nothing overwritten; compare and remove them by hand');
    else
    {
        fs.rmdirSync(from);
        log(`  docs migration (${label}): ${oldName}/ merged into ${newName}/`);
    }
    return 'merged';
}

// 'none' | 'moved' | 'merged' | 'held' (raw copies git would not keep out at the new name).
export function migrateUsageReport({ projectRoot, docsPath, dataPath = '.alfred', log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, log?: Log | undefined }): 'none' | 'moved' | 'merged' | 'held'
{
    const rel = (p: string): string => path.relative(projectRoot, p).split(path.sep).join('/');
    const from = path.resolve(projectRoot, String(docsPath || ''), USAGE_REPORT_OLD);
    const to = path.resolve(projectRoot, String(dataPath || '.alfred'), ...USAGE_REPORT_HOME);
    try { if (!fs.statSync(from).isDirectory()) return 'none'; }
    catch { return 'none'; }
    if (holdsRaw(from) && !rawStaysOut(projectRoot, rel(to)))
    {
        log(`  !! docs migration (usage report): ${rel(from)}/ ${rawHeld(rel(from), rel(to))}`);
        return 'held';
    }
    return moveDocsFolder(projectRoot, rel(from), rel(to), 'usage report', log);
}

// THE `superpowers/` FOLDER goes in 2.2.2: the name was the superpowers plugin's, a pick the stack dropped in 2.0.0,
// and read as that plugin's folder (the user's ruling of 2026-10-06). EVERY folder in it moves up to the docs root
// (plans/, specs/ and whatever else a run wrote there), merged the moveDocsFolder way, and a loose file moves when the
// root lacks it; a clash stays at the old name, named, never overwritten. `superpowers/` goes once only OS litter is
// left. Returns { <entry>: 'moved' | 'merged' | 'kept' }, empty when there is no such folder.
export const OS_LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
export function migratePlans({ projectRoot, docsPath, rules = [], instructions = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }): Record<string, string>
{
    const base = path.resolve(projectRoot, String(docsPath || ''));
    const results = movePlans(base, log);
    repointSuperpowers({ projectRoot, docsPath, base, rules, instructions, log });
    return results;
}
function movePlans(base: string, log: Log): Record<string, string>
{
    const old = path.join(base, 'superpowers');
    let entries;
    try { entries = fs.readdirSync(old, { withFileTypes: true }); }
    catch { return {}; }
    const results: Record<string, string> = {};
    for (const e of entries)
    {
        if (OS_LITTER.has(e.name)) continue;
        if (e.isDirectory()) { results[e.name] = moveDocsFolder(base, `superpowers/${e.name}`, e.name, 'superpowers', log); continue; }
        if (fs.existsSync(path.join(base, e.name)))
        {
            log(`  !! docs migration (superpowers): ${e.name} is already at the docs root - superpowers/${e.name} is left in place, nothing overwritten; compare and remove it by hand`);
            results[e.name] = 'kept';
            continue;
        }
        moveKeepingHistory(base, path.join(old, e.name), path.join(base, e.name));
        log(`  docs migration (superpowers): superpowers/${e.name} -> ${e.name}`);
        results[e.name] = 'moved';
    }
    try
    {
        const left = fs.readdirSync(old);
        if (left.every((n) => OS_LITTER.has(n)))
        {
            for (const n of left) fs.rmSync(path.join(old, n), { force: true });
            fs.rmdirSync(old);
            log('  docs migration (superpowers): superpowers/ removed - its folders now sit at the docs root');
        }
    }
    catch { /* a clash keeps it */ }
    return results;
}

// The superpowers/ move's re-point, the repointDocs way (audit 2026-10-10 C23: a project's AGENTS.md still named
// `.alfred/docs/superpowers/` after the 2.2.2 move, and only the model's own grep found it). A mention of
// `<docs>/superpowers/<entry>` is stale once the entry sits at the docs root and not under superpowers/ - so a move an
// earlier run made heals too. A generated rule is rewritten; the project's own instruction file is named, never
// rewritten. Returns the rule files rewritten.
function repointSuperpowers({ projectRoot, docsPath, base, rules = [], instructions = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, base: string, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }): string[]
{
    const root = String(docsPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!root) return [];
    const escape = (o: string): string => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![A-Za-z0-9_./-])${escape(root)}/superpowers/([A-Za-z0-9][A-Za-z0-9._-]*)`, 'g');
    const stale = (entry: string): boolean => !fs.existsSync(path.join(base, 'superpowers', entry)) && fs.existsSync(path.join(base, entry));
    const rel = (file: string): string => path.relative(projectRoot, file).split(path.sep).join('/');
    const out = [];
    for (const file of rules)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        let n = 0;
        const next = text.replace(re, (whole, entry) => (stale(entry) ? (n += 1, `${root}/${entry}`) : whole));
        if (!n) continue;
        try { fs.writeFileSync(file, next); }
        catch (err) { log(`  !! docs migration (superpowers): ${rel(file)} names ${n} moved path(s) and could not be re-pointed (${(err as Error).message}) - re-run its capture`); continue; }
        out.push(rel(file));
        log(`  docs migration (superpowers): ${rel(file)} - ${n} path(s) re-pointed to the docs root`);
    }
    for (const file of instructions)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const hits = [...new Set([...text.matchAll(re)].filter((m) => stale(m[1] as string)).map((m) => (m[1] as string)))];
        for (const entry of hits) log(`  !! ${rel(file)} is yours and names ${root}/superpowers/${entry}, which moved to ${root}/${entry} - re-point it by hand`);
    }
    return out;
}
