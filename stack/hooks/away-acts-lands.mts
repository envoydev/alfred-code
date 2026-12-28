// away-acts-lands.mts - the paths of a call and what its earlier commands put there: the names a glob word takes, what a copy, a
// move or a redirect fills, and whether a write stays in the scratchpad.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { COPY_RECURSES, GLOB_MATCHES_MAX, STREAMS } from './away-acts-reads-constants.mts';
import type { Part, ReadCtx } from './away-acts-types.mts';

export interface Fill { dest: string; src: string | null; kind: 'copy' | 'redirect' | 'move' }

// A bracket is read as itself: no word holds an unquoted one.
const GLOB_SIGN = /[*?]/;

// Whether a name fits a pattern of `*` and `?`. It goes back to the last star alone, so no pattern makes it take long.
export function globMatches(pattern: string, name: string): boolean
{
    let p = 0;
    let n = 0;
    let star = -1;
    let mark = 0;
    while (n < name.length)
    {
        const c = pattern[p];
        if (c === '*') { star = p++; mark = n; }
        else if (c !== undefined && (c === '?' || c === name[n])) { p += 1; n += 1; }
        else if (star >= 0) { p = star + 1; n = ++mark; }
        else return false;
    }
    while (pattern[p] === '*') p += 1;
    return p === pattern.length;
}
// A word as the path it names from a folder. It is not normalised: the system follows a `..` after a link, and so does the real path.
export const absOf = (word: string, cwd: string): string => (path.isAbsolute(word) ? word : `${cwd}/${word}`);
// A folder one cannot enter is no folder: a `cd` to it fails, and what stands after it runs where the shell was.
export const isDir = (file: string): boolean =>
{
    try
    {
        if (!fs.statSync(file).isDirectory()) return false;
        fs.accessSync(file, fs.constants.X_OK);
        return true;
    }
    catch { return false; }
};
export const under = (file: string, folder: string): boolean => file === folder || file.startsWith(folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`);
// A path as macOS and Windows may match it: another letter case or Unicode form opens the same file there. For a path an earlier
// command of the call named, where a match only adds a stop; a test for being inside an allowed folder compares as written.
export const folded = (file: string): string => file.normalize('NFKD').toUpperCase().toLowerCase();

// The paths a glob word names now, the word itself where it names none; null where the look cannot say (`**`, too many, no time).
export function globbed(word: string, cwd: string, left?: () => number): string[] | null
{
    const abs = absOf(word, cwd);
    if (!GLOB_SIGN.test(word)) return [abs];
    if (word.includes('**')) return null;
    let found = [path.parse(abs).root];
    for (const segment of abs.slice((found[0] as string).length).split('/').filter(Boolean))
    {
        if (!GLOB_SIGN.test(segment)) { found = found.map((dir) => `${dir.replace(/\/$/, '')}/${segment}`); continue; }
        const pattern = segment.toLowerCase();
        const next: string[] = [];
        for (const dir of found)
        {
            let names: string[];
            try { names = fs.readdirSync(dir); } catch { continue; }
            for (const name of names)
            {
                if (left && left() <= 0) return null;
                if ((segment.startsWith('.') || !name.startsWith('.')) && globMatches(pattern, name.toLowerCase())) next.push(`${dir.replace(/\/$/, '')}/${name}`);
            }
            if (next.length > GLOB_MATCHES_MAX) return null;
        }
        found = next;
    }
    return found.length ? found : [abs];
}

const recurses = (part: Part): boolean => part.argv.some((word) => /^-[a-zA-Z]+$/.test(word) && COPY_RECURSES.test(word));
const tarDir = (part: Part): string => { const at = part.argv.indexOf('-C'); return at >= 0 ? absOf(part.argv[at + 1] ?? '', part.cwd) : part.cwd; };

// Where the earlier commands of the call put something: a path under it is no better known than what they put there.
export function fillsOf(before: readonly Part[]): Fill[]
{
    const fills: Fill[] = [];
    for (const part of before)
    {
        for (const r of part.redirects) if (!r.reads && !STREAMS.includes(r.target)) fills.push({ dest: path.resolve(part.cwd, r.target), src: null, kind: 'redirect' });
        const words = part.argv.filter((word) => !word.startsWith('-'));
        const dest = path.resolve(part.cwd, words[words.length - 1] ?? '.');
        if (part.name === 'mv' || part.name === 'ln') fills.push({ dest, src: null, kind: 'move' });
        if (part.name === 'tar') fills.push({ dest: path.resolve(tarDir(part)), src: null, kind: 'move' });
        if (part.name !== 'cp') continue;
        const into = isDir(dest);
        for (const word of words.slice(0, -1))
        {
            const src = absOf(word, part.cwd);
            fills.push({ dest: into ? path.join(dest, path.basename(src)) : dest, src, kind: 'copy' });
        }
    }
    return fills;
}

const madeBy = (before: readonly Part[], folder: string): boolean =>
    before.some((part) => part.name === 'mkdir' && part.argv.some((word) => !word.startsWith('-') && under(path.resolve(part.cwd, word), folder)));
// A move, a link, an unpacking or a recursive copy can bring a link to a place at or above the target; this command's own copy is it.
const broughtThere = (target: string, before: readonly Part[]): boolean =>
    before.some((part) => ['mv', 'ln', 'tar'].includes(part.name) || (part.name === 'cp' && recurses(part)))
    && fillsOf(before).some((fill) => (fill.kind === 'move' || (fill.kind === 'copy' && fill.dest !== target)) && under(folded(target), folded(fill.dest)));

// Whether a write or a delete at this path stays in the scratchpad: each parent a real folder there, or one an earlier `mkdir`
// makes, the path itself no link and no file with a second name, and nothing moved, linked or unpacked over it before.
export function landsIn(abs: string, before: readonly Part[], ctx: ReadCtx): boolean
{
    try
    {
        // A glob sign names whatever is there when the command runs, so no caller can land a write through one.
        if (!ctx.scratch || GLOB_SIGN.test(abs) || abs.split(/[\\/]/).includes('..')) return false;
        const target = path.resolve(abs);
        // A name a later glob would hand over as a flag, and a repository's own files, which make the next `git` there run what
        // they name.
        if (path.basename(target).startsWith('-') || abs.toLowerCase().split(/[\\/]/).includes('.git')) return false;
        if (broughtThere(target, before)) return false;
        try { const stat = fs.lstatSync(target); if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) return false; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
        let folder = path.dirname(target);
        const missing: string[] = [path.basename(target)];
        while (!fs.existsSync(folder))
        {
            // A link with no target is there for the write and not for `exists`.
            try { fs.lstatSync(folder); return false; } catch { /* nothing stands there */ }
            if (!madeBy(before, folder) || path.dirname(folder) === folder) return false;
            missing.unshift(path.basename(folder));
            folder = path.dirname(folder);
        }
        if (!isDir(folder)) return false;
        const lands = path.join(fs.realpathSync.native(folder), ...missing);
        const root = fs.realpathSync.native(ctx.scratch);
        return lands !== root && under(lands, root);
    }
    catch { return false; }
}
