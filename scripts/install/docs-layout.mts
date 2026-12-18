// The docs layer, the 2.8.0 layout: the DOCS_IGNORE tables and migrateLayout.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { DOCS_STATE_IGNORE } from '../../stack/mcp/data-root.mts';
import { LAYOUT_MOVES, flowKind, type LayoutMove } from '../../stack/hooks/layout.mts';
import type { Log } from './docs-types.mts';
import { rawHeld, holdsRaw, rawStaysOut, OS_LITTER } from './docs-plans.mts';

// THE DOCS ROOT'S OWN .gitignore - only for a docs root OUTSIDE the data root, or under a data root whose
// .gitignore is the project's own: everywhere else the data root's one file carries these rules (data-root.mts
// dataIgnoreText, the user's ruling of 2026-10-13) and an update removes this file when it is the stack's text.
// `local` keeps the whole root out of git - and git then answers check-ignore for the root, so the four-home rule
// reads it back as kept out. `git` commits the docs and keeps out what is machine-local under them (data-root.mts
// DOCS_STATE_IGNORE): the run book's old credentials file, the awareness inventory and the hooks' pre-2.8.0 state homes,
// which a session started before the update still writes - the state itself left for the data root's state/ and
// statistics/ in 2.8.0 (docs.migrateLayout).
export const DOCS_IGNORE = {
    local: '# alfred-code: the docs root is machine-local (ALFRED_CODE_DOCS_VERSIONING=local)\n*\n',
    git: '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + `${DOCS_STATE_IGNORE.join('\n')}\n`,
};
// Texts an earlier release wrote, still the stack's own: an update replaces them instead of keeping them as
// the project's. 2.1.3's git text had no usage-report line; up to 2.1.6 the folder was `alfred-code-usage-report/`;
// up to 2.4.0 there was no credentials line; up to 2.5.0 no awareness line; up to 2.7.0 a header naming the hooks' state,
// `/.branches/` and the whole `/history/` (the third row); up to 2.8.0 no personal preferences lines (the second); up to
// 3.4.1 no USER-AWARENESS.md line (the first - final review I2: without it a 3.4.1 file read as the project's own).
export const DOCS_IGNORE_FORMER = [
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n'
        + '# the user\'s own preferences - how they want the assistant to work, and their code taste\n'
        + '/preferences/PERSONAL-PREFERENCES.md\n/preferences/PERSONAL-CODE-PREFERENCES.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n',
    '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/alfred-code-usage-report/**/*.jsonl\n',
];

// THE 2.8.0 LAYOUT (the user's rulings of 2026-10-20): the hooks' state and ledgers leave the docs root for the data
// root's state/ and statistics/, the working papers gather under work/ and the quality loops' output under quality/ -
// the move map is layout.mts LAYOUT_MOVES, which the hooks read too. Run after migratePlans (superpowers/plans/ reaches
// plans/ first) and after the .gitignore step (a nested history/.gitignore of the stack's is gone before history/ moves).
// Built the moveDocsRoot way, file by file: a file git tracks through `git mv`, any other by rename; a file its new home
// already holds stays at the old path, named, never overwritten; any failure puts back every file this call moved and
// every folder it made, then rethrows naming the file; a folder the moves emptied is removed. `.branches/` goes only
// while empty - a doc version is never deleted (the session-start line asks the user to re-apply and prune it). A second
// run moves nothing and says `layout: current`. Returns { moved, kept, removed }, project-relative.
// `leave`: base names in a row's own folder this call neither moves nor names (migrateArchitecture merges watch.json
// itself); `tail: false` drops the .branches/ line and the `layout: current` fallback, which the update's own general call
// prints once.
// E-batch ab-C5: the tracked files under the data root's state/ and statistics/ that its .gitignore covers - `git mv` kept
// each tracked through the move, or a teammate committed it. Project-relative, sorted; [] with no git or no work tree.
// `--no-index`: without it git never reports a tracked file as ignored. A file gone from disk is no longer one.
function trackedIgnoredState(projectRoot: string, dataBase: string): string[]
{
    const rel = path.relative(projectRoot, dataBase).split(path.sep).join('/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
    const git = (args: string[], input?: string) => rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', '-C', projectRoot, ...args],
        { encoding: 'utf8', timeout: 10000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, ...(input === undefined ? { stdio: ['ignore', 'pipe', 'ignore'] } : { input, stdio: ['pipe', 'pipe', 'ignore'] }) });
    const listed = git(['ls-files', '-z', '--', `${rel}/state`, `${rel}/statistics`]);
    if (!listed || listed.status !== 0) return [];
    const files = String(listed.stdout || '').split('\0').filter((f) => f && fs.existsSync(path.join(projectRoot, ...f.split('/'))));
    if (!files.length) return [];
    const ignored = git(['check-ignore', '--no-index', '-z', '--stdin'], `${files.join('\0')}\0`);
    // 1: none of them ignored; anything else but 0: no answer to act on
    if (!ignored || ignored.status !== 0) return [];
    return String(ignored.stdout || '').split('\0').filter(Boolean).sort();
}

// `told` (ab-C5): the paths the stamp's `untrack-told:` line holds - named by an earlier run, so not again. `out.untrackTold`
// is the record to write back: those still tracked and ignored, plus the ones named now.
export function migrateLayout({ projectRoot, docsPath, dataPath, log = () => {}, moves = LAYOUT_MOVES, leave = [], tail = true, told = [] }: { projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, log?: Log | undefined, moves?: readonly LayoutMove[] | undefined, leave?: string[] | undefined, tail?: boolean | undefined, told?: string[] | undefined })
{
    const docsBase = path.resolve(projectRoot, String(docsPath || ''));
    const dataBase = path.resolve(projectRoot, String(dataPath || '.alfred'));
    const rel = (p: string): string => path.relative(projectRoot, p).split(path.sep).join('/');
    const out: { moved: string[], kept: string[], removed: string[], merged: string[], untrackTold?: string[] } = { moved: [], kept: [], removed: [], merged: [] };
    let tracked = new Set();
    try { tracked = new Set(String(rt.execCommand('git', ['-C', projectRoot, 'ls-files', '-z', '--', rel(docsBase) || '.'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).split('\0').filter(Boolean)); }
    catch { tracked = new Set(); }
    const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
    const filesUnder = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
        .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : OS_LITTER.has(e.name) ? [] : [path.join(dir, e.name)]));

    // Every move as a group (one log line): its source, its destination folder and the file pairs.
    const groups: { from: string, to: string, pairs: [string, string][], data?: boolean, raw?: boolean }[] = [];
    const group = (from: string, to: string) => { let g = groups.find((x) => x.from === from && x.to === to); if (!g) groups.push(g = { from, to, pairs: [] }); return g; };
    const sources = [];
    const notFolders: [string, string][] = [];
    const notMapped = [];
    for (const m of moves)
    {
        if (m.removeIfEmpty || m.lintOnly) continue;
        const from = path.join(docsBase, ...m.from.split('/'));
        if (m.file)
        {
            if (fs.existsSync(from) && !isDir(from))
            {
                const g = group(from, path.join(dataBase, ...m.to.split('/')));
                g.data = true;
                g.pairs.push([from, g.to]);
            }
            continue;
        }
        // A file where a folder move expects a folder is no old home of the stack's: left, and named every run.
        if (!isDir(from)) { if (fs.existsSync(from)) notFolders.push([from, path.join(m.base === 'data' ? dataBase : docsBase, ...(m.split ? 'state' : m.to).split('/'))]); continue; }
        sources.push(from);
        if (m.split === 'flow')
        {
            for (const file of filesUnder(from))
            {
                const kind = flowKind(path.relative(from, file).split(path.sep)[0]);
                const to = path.join(dataBase, 'state', kind);
                const g = group(from, to);
                g.data = true;
                g.pairs.push([file, path.join(to, path.relative(from, file))]);
            }
            continue;
        }
        const to = path.join(m.base === 'data' ? dataBase : docsBase, ...m.to.split('/'));
        const g = group(from, to);
        g.data = m.base === 'data';
        // the usage audit's raw transcript copies move only where git keeps them out (migrateUsageReport's rule)
        g.raw = m.from === 'usage-report';
        for (const file of filesUnder(from))
        {
            const inner = path.relative(from, file);
            if (leave.includes(inner)) continue;
            if (!m.rename) { g.pairs.push([file, path.join(to, inner)]); continue; }
            // a renaming row (the coverage doc, 2026-10-29) maps each file's first segment; one it does not map stays
            const [first, ...rest] = (inner.split(path.sep) as [string, ...string[]]);
            if (Object.hasOwn(m.rename, first)) g.pairs.push([file, path.join(to, (m.rename[first] as string), ...rest)]);
            else notMapped.push(file);
        }
    }

    const done: (['fs' | 'git', string, string] | ['restore', string, string, Buffer, Buffer])[] = [];
    const made: string[] = [];
    const ensureDir = (dir: string) =>
    {
        const missing = [];
        for (let at = dir; !fs.existsSync(at) && path.dirname(at) !== at; at = path.dirname(at)) missing.unshift(at);
        if (missing.length) { fs.mkdirSync(dir, { recursive: true }); made.push(...missing); }
    };
    const gitMv = (a: string, b: string) => rt.execCommand('git', ['-C', projectRoot, 'mv', '--', rel(a), rel(b)], { stdio: 'ignore' });
    const lines = [];
    for (const [from, to] of notFolders)
    {
        out.kept.push(rel(from));
        lines.push(`  layout: kept ${rel(from)} - a file where a folder moving to ${rel(to)} belongs`);
    }
    for (const file of notMapped)
    {
        out.kept.push(rel(file));
        lines.push(`  layout: kept ${rel(file)} - no new home for it`);
    }
    try
    {
        for (const g of groups)
        {
            if (g.raw && holdsRaw(g.from) && !rawStaysOut(projectRoot, rel(g.to)))
            {
                out.kept.push(rel(g.from));
                lines.push(`  !! layout: ${rel(g.from)} ${rawHeld(rel(g.from), rel(g.to))}`);
                continue;
            }
            let n = 0;
            for (const [from, to] of g.pairs)
            {
                if (fs.existsSync(to) && !(g.data && !isDir(to)))
                {
                    out.kept.push(rel(from));
                    lines.push(`  layout: kept ${rel(from)} - ${rel(to)} already holds it`);
                    continue;
                }
                if (fs.existsSync(to))
                {
                    // An older hook beside a 2.8.0 one writes both homes: a ledger's rows join the new file, and any
                    // other state file is the new home's copy, the one the hooks read (layout.mts pick) - an old
                    // approval never replaces it. Kept at the old path, the pair clashed on every later run.
                    const pair: [Buffer, Buffer] = [fs.readFileSync(from), fs.readFileSync(to)];
                    done.push(['restore', from, to, ...pair]);
                    if (from.endsWith('.jsonl'))
                    {
                        fs.appendFileSync(to, Buffer.concat([pair[1].length && pair[1][pair[1].length - 1] !== 0x0a ? Buffer.from('\n') : Buffer.alloc(0), pair[0]]));
                        lines.push(`  layout: merged ${rel(from)} into ${rel(to)}`);
                    }
                    else lines.push(`  layout: removed ${rel(from)} - ${rel(to)} is the copy the hooks read`);
                    fs.rmSync(from);
                    out.merged.push(rel(from));
                    continue;
                }
                try
                {
                    ensureDir(path.dirname(to));
                    let how: 'fs' | 'git' = 'fs';
                    if (tracked.has(rel(from))) { try { gitMv(from, to); how = 'git'; } catch { /* git refused (a conflicted index): the rename below */ } }
                    if (how === 'fs') fs.renameSync(from, to);
                    done.push([how, from, to]);
                    n += 1;
                }
                catch (err) { throw new Error(`${rel(from)}: ${(err as Error).message}`, { cause: err }); }
            }
            if (n)
            {
                out.moved.push(`${rel(g.from)} -> ${rel(g.to)}`);
                lines.push(`  layout: ${rel(g.from)} -> ${rel(g.to)} (${n} file${n === 1 ? '' : 's'})`);
            }
        }
    }
    catch (err)
    {
        for (const [how, from, to, fromBytes, toBytes] of done.reverse())
        {
            try
            {
                fs.mkdirSync(path.dirname(from), { recursive: true });
                if (how === 'restore') { fs.writeFileSync(from, fromBytes); fs.writeFileSync(to, toBytes); }
                else if (how === 'git') gitMv(to, from);
                else fs.renameSync(to, from);
            }
            catch { /* the error below names the move; a file that cannot go back stays where it is */ }
        }
        for (const dir of made.reverse()) { try { fs.rmdirSync(dir); } catch { /* not empty: something else is there */ } }
        throw err;
    }
    // Only folders the moves emptied (OS litter aside): a folder still holding a kept file stays.
    const prune = (dir: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) if (e.isDirectory()) prune(path.join(dir, e.name));
        try
        {
            const left = fs.readdirSync(dir);
            if (left.every((name) => OS_LITTER.has(name))) { for (const name of left) fs.rmSync(path.join(dir, name), { force: true }); fs.rmdirSync(dir); }
        }
        catch { /* left in place */ }
    };
    for (const dir of sources) prune(dir);
    const branches = path.join(docsBase, '.branches');
    if (tail && isDir(branches))
    {
        if (fs.readdirSync(branches).every((name) => OS_LITTER.has(name)))
        {
            prune(branches);
            out.removed.push(rel(branches));
            lines.push('  layout: removed empty .branches/');
        }
        else
        {
            out.kept.push(rel(branches));
            lines.push('  layout: kept .branches/ - it holds doc versions, prune them first');
        }
    }
    for (const line of lines.length || !tail ? lines : ['  layout: current']) log(line);
    // Once per run (the general pass, never the architecture move's own call), after every move held: name each tracked file
    // the data root's .gitignore covers, with the command that untracks it - the update never changes the index (ab-C5).
    if (tail)
    {
        const now = trackedIgnoredState(projectRoot, dataBase);
        const before = new Set(told);
        for (const p of now.filter((f) => !before.has(f)))
            log(`  layout: ${p} is ignored state git still tracks - \`git rm --cached -- ${p}\` stops tracking it; committed, that deletes it from every teammate's checkout on their next pull`);
        out.untrackTold = now.filter((f) => !f.includes(','));
    }
    return out;
}

// Every file under `dir`, relative, forward slashes - dot folders (`.branches/`) and ignored files included.
export function filesUnder(dir: string): string[]
{
    const out: string[] = [];
    const walk = (abs: string, rel: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(path.join(abs, e.name), r);
            else out.push(r);
        }
    };
    walk(dir, '');
    return out.sort();
}
