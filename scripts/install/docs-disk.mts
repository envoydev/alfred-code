// The docs layer's reads and small moves on disk, and what git tracks there.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { RESERVED_DOMAIN_NAMES } from '../../stack/hooks/docs-constants.mts';
import { ARCH, WATCH_FILE } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';

const gitIn = (dir: string, args: string[]) => rt.execCommand('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// Whether git tracks a file at or under `rel` (relative to `dir`); false with no git or no repository.
export function gitTracksAny(dir: string, rel: string): boolean
{
    try { return String(gitIn(dir, ['ls-files', '--', rel])).trim() !== ''; }
    catch { return false; }
}

// A folder under the docs root is a DOMAIN when it holds a watch.json - architecture/ is
// grandfathered without one. The engine's reserved names (docs-constants.mts) are never domains: the
// same rule as its own domains().
export function domains(docsBase: string): string[]
{
    let names;
    try { names = fs.readdirSync(docsBase, { withFileTypes: true }); }
    catch { return []; }
    return names
        .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !RESERVED_DOMAIN_NAMES.has(d.name))
        .map((d) => d.name)
        .filter((name) => name === ARCH || fs.existsSync(path.join(docsBase, name, WATCH_FILE)))
        .sort();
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

export function holdsRaw(dir: string): boolean
{
    for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        if (e.isDirectory() ? holdsRaw(path.join(dir, e.name)) : e.name.endsWith('.jsonl')) return true;
    return false;
}

export function rawStaysOut(base: string, folder: string): boolean
{
    try { gitIn(base, ['rev-parse', '--is-inside-work-tree']); }
    catch { return true; }
    try { gitIn(base, ['check-ignore', '-q', '--', `${folder}/session/x.jsonl`]); return true; }
    catch { return false; }
}

// A path git tracks anything under (a `git`-mode root commits the reports) moves with `git mv`, so git sees a
// staged rename and keeps its history; anything else is a plain rename.
export function moveKeepingHistory(base: string, src: string, dst: string): void
{
    const from = relPosix(base, src);
    if (gitTracksAny(base, from))
    {
        try { gitIn(base, ['mv', '--', from, relPosix(base, dst)]); return; }
        catch { /* git refused (a conflicted index): the plain rename below still moves it */ }
    }
    fs.renameSync(src, dst);
}

// The same for a file a move takes away: a tracked one goes through `git rm`, so the index records the delete beside the
// staged renames instead of one left unstaged (the 3.5.0 review, M5); anything else, or a refusal, is a plain remove.
export function removeKeepingHistory(file: string): void
{
    const [dir, name] = [path.dirname(file), path.basename(file)];
    if (gitTracksAny(dir, name))
    {
        try { gitIn(dir, ['rm', '-q', '--', name]); return; }
        catch { /* git refused (a locked index, local edits): the plain remove below */ }
    }
    fs.rmSync(file);
}

// The folder goes when every name left in it is in `litter`; false when it stays or was not there.
export function removeIfOnly(dir: string, litter: ReadonlySet<string>): boolean
{
    try
    {
        const left = fs.readdirSync(dir);
        if (!left.every((name) => litter.has(name))) return false;
        for (const name of left) fs.rmSync(path.join(dir, name), { force: true });
        fs.rmdirSync(dir);
        return true;
    }
    catch { return false; }
}

// The same for a whole tree, the deepest folder first: only what a move emptied goes, a folder still holding a file stays.
// A linked folder is no directory entry, so the walk never enters one.
export function pruneEmptied(dir: string, litter: ReadonlySet<string> = new Set()): void
{
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory()) pruneEmptied(path.join(dir, e.name), litter);
    removeIfOnly(dir, litter);
}

// The ledger rows of `from` after the last row of `to`, on a line of their own.
export function appendRows(from: Buffer, to: Buffer, file: string): void
{
    fs.appendFileSync(file, Buffer.concat([to.length && to[to.length - 1] !== 0x0a ? Buffer.from('\n') : Buffer.alloc(0), from]));
}
