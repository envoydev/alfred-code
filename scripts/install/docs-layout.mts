// The docs layer, the 2.8.0 layout: the plan of the moves, the moves with their way back, and what is named after them.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { DATA_ROOT_DEFAULT } from '../../stack/mcp/data-root.mts';
import { LAYOUT_MOVES, flowKind, type LayoutMove } from '../../stack/hooks/layout.mts';
import type { LayoutDone, LayoutGroup, LayoutPlan, LayoutResult, Log } from './docs-types.mts';
import { STATE_GIT_MS } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { docsBaseOf, rawHeld } from './docs-text.mts';
import { appendRows, holdsRaw, pruneEmptied, rawStaysOut } from './docs-disk.mts';
import { isDirectory } from '../core/disk-reads.mts';
import { OS_LITTER } from '../../stack/hooks/docs-session-constants.mts';

// E-batch ab-C5: the tracked files under the data root's state/ and statistics/ that its .gitignore covers - `git mv` kept
// each tracked through the move, or a teammate committed it. Project-relative, sorted; [] with no git or no work tree.
// `--no-index`: without it git never reports a tracked file as ignored. A file gone from disk is no longer one.
function trackedIgnoredState(projectRoot: string, dataBase: string): string[]
{
    const rel = relPosix(projectRoot, dataBase);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
    const git = (args: string[], input?: string) => rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', '-C', projectRoot, ...args],
        { encoding: 'utf8', timeout: STATE_GIT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, ...(input === undefined ? { stdio: ['ignore', 'pipe', 'ignore'] } : { input, stdio: ['pipe', 'pipe', 'ignore'] }) });
    const listed = git(['ls-files', '-z', '--', `${rel}/state`, `${rel}/statistics`]);
    if (!listed || listed.status !== 0) return [];
    const files = String(listed.stdout || '').split('\0').filter((f) => f && fs.existsSync(path.join(projectRoot, ...f.split('/'))));
    if (!files.length) return [];
    const ignored = git(['check-ignore', '--no-index', '-z', '--stdin'], `${files.join('\0')}\0`);
    // 1: none of them ignored; anything else but 0: no answer to act on
    if (!ignored || ignored.status !== 0) return [];
    return String(ignored.stdout || '').split('\0').filter(Boolean).sort();
}

// Every file under `dir` but OS litter, by its full path. A folder that cannot be read throws: a move never skips a file unsaid.
const movable = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? movable(path.join(dir, e.name)) : OS_LITTER.has(e.name) ? [] : [path.join(dir, e.name)]));

// Every move as a group (one log line): its source, its destination folder and the file pairs. Nothing is written.
function layoutPlan({ docsBase, dataBase, moves, leave }: { docsBase: string, dataBase: string, moves: readonly LayoutMove[], leave: string[] }): LayoutPlan
{
    const plan: LayoutPlan = { groups: [], sources: [], notFolders: [], notMapped: [] };
    const { groups } = plan;
    const group = (from: string, to: string): LayoutGroup => { let g = groups.find((x) => x.from === from && x.to === to); if (!g) groups.push(g = { from, to, pairs: [] }); return g; };
    for (const m of moves)
    {
        if (m.removeIfEmpty || m.lintOnly) continue;
        const from = path.join(docsBase, ...m.from.split('/'));
        if (m.file)
        {
            if (fs.existsSync(from) && !isDirectory(from))
            {
                const g = group(from, path.join(dataBase, ...m.to.split('/')));
                g.data = true;
                g.pairs.push([from, g.to]);
            }
            continue;
        }
        // A file where a folder move expects a folder is no old home of the stack's: left, and named every run.
        if (!isDirectory(from)) { if (fs.existsSync(from)) plan.notFolders.push([from, path.join(m.base === 'data' ? dataBase : docsBase, ...(m.split ? 'state' : m.to).split('/'))]); continue; }
        plan.sources.push(from);
        if (m.split === 'flow')
        {
            for (const file of movable(from))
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
        for (const file of movable(from))
        {
            const inner = path.relative(from, file);
            if (leave.includes(inner)) continue;
            if (!m.rename) { g.pairs.push([file, path.join(to, inner)]); continue; }
            // a renaming row (the coverage doc, 2026-10-29) maps each file's first segment; one it does not map stays
            const [first, ...rest] = (inner.split(path.sep) as [string, ...string[]]);
            if (Object.hasOwn(m.rename, first)) g.pairs.push([file, path.join(to, (m.rename[first] as string), ...rest)]);
            else plan.notMapped.push(file);
        }
    }
    return plan;
}

// The files git tracks under a folder of the project, project-relative; none with no git or no repository.
function trackedUnder(projectRoot: string, rel: string): ReadonlySet<string>
{
    try { return new Set(String(rt.execCommand('git', ['-C', projectRoot, 'ls-files', '-z', '--', rel || '.'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).split('\0').filter(Boolean)); }
    catch { return new Set(); }
}

// The groups moved, each kept, merged and moved file into `out` and `lines`. A failure puts back every file this call moved
// and every folder it made, then rethrows naming the file.
function moveGroups({ projectRoot, docsBase, groups, out, lines }: { projectRoot: string, docsBase: string, groups: LayoutGroup[], out: LayoutResult, lines: string[] }): void
{
    const rel = (p: string): string => relPosix(projectRoot, p);
    const tracked = trackedUnder(projectRoot, rel(docsBase));
    const gitMv = (a: string, b: string) => rt.execCommand('git', ['-C', projectRoot, 'mv', '--', rel(a), rel(b)], { stdio: 'ignore' });
    const done: LayoutDone[] = [];
    const made: string[] = [];
    const ensureDir = (dir: string): void =>
    {
        const missing = [];
        for (let at = dir; !fs.existsSync(at) && path.dirname(at) !== at; at = path.dirname(at)) missing.unshift(at);
        if (missing.length) { fs.mkdirSync(dir, { recursive: true }); made.push(...missing); }
    };
    // An older hook beside a 2.8.0 one writes both homes: a ledger's rows join the new file, and any
    // other state file is the new home's copy, the one the hooks read (layout.mts pick) - an old
    // approval never replaces it. Kept at the old path, the pair clashed on every later run.
    const merge = (from: string, to: string): void =>
    {
        const [old, held] = [fs.readFileSync(from), fs.readFileSync(to)];
        done.push(['restore', from, to, old, held]);
        if (from.endsWith('.jsonl'))
        {
            appendRows(old, held, to);
            lines.push(`  layout: merged ${rel(from)} into ${rel(to)}`);
        }
        else lines.push(`  layout: removed ${rel(from)} - ${rel(to)} is the copy the hooks read`);
        fs.rmSync(from);
        out.merged.push(rel(from));
    };
    const move = (from: string, to: string): void =>
    {
        try
        {
            ensureDir(path.dirname(to));
            let how: 'fs' | 'git' = 'fs';
            if (tracked.has(rel(from))) { try { gitMv(from, to); how = 'git'; } catch { /* git refused (a conflicted index): the rename below */ } }
            if (how === 'fs') fs.renameSync(from, to);
            done.push([how, from, to]);
        }
        catch (err) { throw new Error(`${rel(from)}: ${(err as Error).message}`, { cause: err }); }
    };
    const putBack = (): void =>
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
            catch { /* the caller's error names the move; a file that cannot go back stays where it is */ }
        }
        for (const dir of made.reverse()) { try { fs.rmdirSync(dir); } catch { /* not empty: something else is there */ } }
    };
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
                if (!fs.existsSync(to)) { move(from, to); n += 1; continue; }
                if (g.data && !isDirectory(to)) { merge(from, to); continue; }
                out.kept.push(rel(from));
                lines.push(`  layout: kept ${rel(from)} - ${rel(to)} already holds it`);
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
        putBack();
        throw err;
    }
}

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
// `told` (ab-C5): the paths the stamp's `untrack-told:` line holds - named by an earlier run, so not again. `untrackTold` in
// the result is the record to write back: those still tracked and ignored, plus the ones named now.
export function migrateLayout({ projectRoot, docsPath, dataPath, log = () => {}, moves = LAYOUT_MOVES, leave = [], tail = true, told = [] }: { projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, log?: Log | undefined, moves?: readonly LayoutMove[] | undefined, leave?: string[] | undefined, tail?: boolean | undefined, told?: string[] | undefined }): LayoutResult
{
    const docsBase = docsBaseOf(projectRoot, docsPath);
    const dataBase = path.resolve(projectRoot, String(dataPath || DATA_ROOT_DEFAULT));
    const rel = (p: string): string => relPosix(projectRoot, p);
    const out: LayoutResult = { moved: [], kept: [], removed: [], merged: [] };
    const plan = layoutPlan({ docsBase, dataBase, moves, leave });
    const lines: string[] = [];
    for (const [from, to] of plan.notFolders)
    {
        out.kept.push(rel(from));
        lines.push(`  layout: kept ${rel(from)} - a file where a folder moving to ${rel(to)} belongs`);
    }
    for (const file of plan.notMapped)
    {
        out.kept.push(rel(file));
        lines.push(`  layout: kept ${rel(file)} - no new home for it`);
    }
    moveGroups({ projectRoot, docsBase, groups: plan.groups, out, lines });
    // Only folders the moves emptied (OS litter aside): a folder still holding a kept file stays.
    for (const dir of plan.sources) pruneEmptied(dir, OS_LITTER);
    const branches = path.join(docsBase, '.branches');
    if (tail && isDirectory(branches))
    {
        if (fs.readdirSync(branches).every((name) => OS_LITTER.has(name)))
        {
            pruneEmptied(branches, OS_LITTER);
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
