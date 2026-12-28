// away-acts-places.mts - where the away judge never lets content be read, what a walk of a folder would open, and what lies inside
// the session's scratchpad. Names and paths alone: no file is opened. Every doubt reads as the closed answer.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ANY_DEPTH_RE, CREDENTIAL_NAME_RE, DOTENV_RE, HISTORY_RE, KEY_FILE_RE, LOOK_ENTRIES_MAX, LOOK_MS, PLACE_PARTS, PLACE_ROOTS, PLACE_ROOTS_OK, PLACE_RUNS,
    PLAIN_GLOB_RE, SOURCE_EXT_RE } from './away-acts-constants.mts';
import { globMatches } from './away-acts-lands.mts';
import type { AwayTools, Entry, WalkFilter } from './away-acts-types.mts';
import { DATA_EXTS } from './guard-data-class-constants.mts';
import { credentialByName } from './guard-secret-value-command.mts';
import { rootOfCall } from './hook-prelude-host.mts';
import type { Env, Payload } from './hook-prelude-types.mts';

type Shared = (p: string) => boolean;
// A path's parts in lower case. macOS keeps /etc under /private, so a real path there names the same place.
const slashed = (abs: string): string => abs.replace(/\\/g, '/').toLowerCase().replace(/^\/private(?=\/etc\/)/, '');
const partsIn = (abs: string): string[] => slashed(abs).split('/').filter(Boolean);
const underPlaceRoot = (abs: string): boolean =>
    !PLACE_ROOTS_OK.includes(slashed(abs)) && PLACE_ROOTS.some((root) => slashed(abs) === root || slashed(abs).startsWith(`${root}/`));

// Whether this one spelling of a path is a credential place. A source file is excepted from the two rules that read a name for what
// it speaks of, never from a place it lies in or a dotenv, history or key name.
function placed(abs: string, shared: Shared, source: boolean): boolean
{
    if (PLACE_ROOTS_OK.includes(slashed(abs))) return false;
    if (underPlaceRoot(abs)) return true;
    const parts = partsIn(abs);
    if (parts.some((part) => PLACE_PARTS.includes(part) || DOTENV_RE.test(part) || HISTORY_RE.test(part) || KEY_FILE_RE.test(part))) return true;
    if (PLACE_RUNS.some((run) => parts.some((_part, at) => run.every((name, i) => parts[at + i] === name)))) return true;
    return !source && (parts.some((part) => CREDENTIAL_NAME_RE.test(part)) || shared(abs));
}

// The typed path and the real one. A real path that cannot be read is a place: what is there cannot be said.
export function credentialPlace(abs: string, shared: (p: string) => boolean): boolean
{
    try
    {
        if (!path.isAbsolute(abs)) return true;
        // On NTFS a colon past the drive names a stream of a file, so `.env::$DATA` opens `.env` under another name.
        if (process.platform === 'win32' && abs.slice(2).includes(':')) return true;
        if (placed(path.resolve(abs), shared, false)) return true;
        if (PLACE_ROOTS_OK.includes(slashed(abs))) return false;
        // .native follows a `..` after a link as the system does; path.resolve would step back before the link.
        return placed(fs.realpathSync.native(abs), shared, false);
    }
    catch { return true; }
}

// A path by its names alone, for one that need not be on the disk (a file as a commit holds it). One that is there is read as
// credentialPlace reads it.
export function namedPlace(abs: string, shared: (p: string) => boolean): boolean
{
    try { return fs.existsSync(abs) ? credentialPlace(abs, shared) : placed(path.resolve(abs), shared, false); }
    catch { return true; }
}

const globTest = (pattern: string, fold: boolean): ((name: string) => boolean) =>
    (fold ? (name) => globMatches(pattern.toLowerCase(), name.toLowerCase()) : (name) => globMatches(pattern, name));
const plainGlob = (pattern: string): string => { const name = pattern.replace(ANY_DEPTH_RE, ''); return PLAIN_GLOB_RE.test(name) ? name : ''; };
// An exclude the look cannot read excludes nothing.
const leftOut = (patterns: readonly string[]): ((name: string) => boolean) =>
{
    const tests = patterns.map(plainGlob).filter(Boolean).map((pattern) => globTest(pattern, false));
    return (name) => tests.some((fits) => fits(name));
};
// An include the look cannot read takes every file; so does none at all.
function takenIn(patterns: readonly string[]): { named: (name: string) => boolean; taken: (name: string) => boolean }
{
    const plain = patterns.map(plainGlob);
    const tests = plain.every(Boolean) ? plain.map((pattern) => globTest(pattern, true)) : [];
    const named = (name: string): boolean => tests.some((fits) => fits(name));
    return { named, taken: (name) => !tests.length || named(name) };
}

const credential: Shared = (p) => { try { return credentialByName(p); } catch { return true; } };

// A file that holds rows of data by its extension. The judge has no count that says one holds no personal data.
export const dataNamed = (file: string): boolean => DATA_EXTS.includes(path.extname(file).toLowerCase());

// What a walk of `dir` would open: the first credential place in it, or the first file `data` names, else clean, else why the
// look is not finished.
export function lookThrough(dir: string, walk: WalkFilter, tools: AwayTools, data: (typed: string, real: string) => boolean = () => false):
    { found: string } | { data: string } | { clean: true } | { unread: string }
{
    try
    {
        // A walk that follows links opens what a link named `l.ts` leads to, so it is looked at. So is one that asks for `*.sql`.
        const source = (pattern: string): boolean => SOURCE_EXT_RE.test(plainGlob(pattern)) && !dataNamed(plainGlob(pattern));
        if (!walk.follow && walk.include.length && walk.include.every(source)) return { clean: true };
        const start = performance.now();
        const cap = walk.cap ?? LOOK_ENTRIES_MAX;
        const excluded = leftOut(walk.exclude);
        const pruned = leftOut(walk.excludeDir);
        const { named, taken } = takenIn(walk.include);
        const queue: string[] = [fs.realpathSync.native(dir)];
        const seen = new Set<string>();
        let looked = 0;
        // The reads `data` makes have a limit of their own, so their time is not the listing's.
        let reading = 0;
        const late = (): boolean => tools.left() <= 0 || performance.now() - start - reading > LOOK_MS;
        for (let folder = queue.pop(); folder !== undefined; folder = queue.pop())
        {
            if (seen.has(folder)) continue;
            seen.add(folder);
            if (late()) return { unread: 'the look ran out of time' };
            for (const item of fs.readdirSync(folder, { withFileTypes: true }))
            {
                if (late()) return { unread: 'the look ran out of time' };
                if (++looked > cap) return { unread: 'too many entries' };
                const entry: Entry = { name: item.name, path: path.join(folder, item.name), link: item.isSymbolicLink() };
                if (entry.link && !walk.follow) continue;
                const real = entry.link ? fs.realpathSync.native(entry.path) : entry.path;
                const isDir = entry.link ? fs.statSync(real).isDirectory() : item.isDirectory();
                if (isDir)
                {
                    if (!pruned(entry.name)) queue.push(real);
                    continue;
                }
                // A name an include takes is looked at whatever excludes it: grep lets the later of the two flags win.
                if (!taken(entry.name) || (excluded(entry.name) && !named(entry.name))) continue;
                const source = SOURCE_EXT_RE.test(real) && SOURCE_EXT_RE.test(entry.name);
                if (placed(entry.path, credential, source) || (entry.link && placed(real, credential, source))) return { found: entry.name };
                const asked = performance.now();
                if (data(entry.path, real)) return { data: entry.name };
                reading += performance.now() - asked;
            }
        }
        return { clean: true };
    }
    catch (error) { return { unread: (error as NodeJS.ErrnoException)?.code || 'a folder that cannot be listed' }; }
}

const holds = (folder: string, inner: string): boolean =>
{
    const rel = path.relative(folder, inner);
    return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
};
const realOr = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

// The session's scratchpad as the payload names it, by its real path; '' where it names none, or one that is no scratchpad: a disk
// root, or a folder that holds the home folder or the project.
export function scratchRoot(payload: Payload, env: Env = process.env): string
{
    try
    {
        const named = payload.scratchpad_dir;
        if (typeof named !== 'string' || !path.isAbsolute(named)) return '';
        const real = fs.realpathSync.native(named);
        const root = rootOfCall(payload, env);
        if (!fs.statSync(real).isDirectory() || real === path.parse(real).root) return '';
        if (!root || holds(real, realOr(root)) || holds(real, realOr(os.homedir()))) return '';
        return real;
    }
    catch { return ''; }
}

// The real path of `abs`, taken from the nearest part of it that is there. A link with no target throws, as does a part that is a
// file where a folder is asked for: macOS and Linux say ENOTDIR there, Windows says only ENOENT, so the part found is looked at.
export function realAhead(abs: string): string
{
    try { fs.lstatSync(abs); }
    catch (error)
    {
        const up = path.dirname(abs);
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || up === abs) throw error;
        const real = realAhead(up);
        if (fs.statSync(real, { throwIfNoEntry: false })?.isDirectory() === false) throw Object.assign(new Error(`${real} is not a folder`), { code: 'ENOTDIR' });
        return path.join(real, path.basename(abs));
    }
    return fs.realpathSync.native(abs);
}

// Strictly inside the scratchpad. A `..` is never read, and a link that leads out is out.
export function inScratch(payload: Payload, abs: string): boolean
{
    try
    {
        const root = scratchRoot(payload);
        if (!root || !path.isAbsolute(abs) || abs.split(/[\\/]/).includes('..')) return false;
        const real = realAhead(path.resolve(abs));
        return real !== root && holds(root, real);
    }
    catch { return false; }
}
