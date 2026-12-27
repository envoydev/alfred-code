// away-acts-files.mts - the data-file, query and scratch-discard rows of the away judge. A data file is read where its text holds
// no personal data, a query gets the words to take out, and a discard goes on where its whole repository is in the scratchpad.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { PRESET_STOPS } from './away-acts-constants.mts';
import {
    DATA_CHUNK, DATA_WHOLE_MAX, DISCARD_BESIDE, DISCARD_BESIDE_GIT,DISCARD_COUNTED, DISCARD_FLAGS, DISCARD_GIT_WRITES, DISCARD_GLOBALS_OK,
    DISCARD_VERBS, WAY_SIZE, wayQuery,
} from './away-acts-files-constants.mts';
import { absOf } from './away-acts-lands.mts';
import { partsOf } from './away-acts-parts.mts';
import { inScratch } from './away-acts-places.mts';
import { STREAMS, SYSTEM_DIRS } from './away-acts-reads-constants.mts';
import type { AwayTools, AwayVerdict, Part, Payload } from './away-acts-types.mts';
import { PII_MIN } from './guard-data-class-constants.mts';
import { piiCounts } from './guard-data-class-pii.mts';

const PASS: AwayVerdict = { answer: 'pass' };
const stop = (why: string): AwayVerdict => ({ answer: 'stop', why });

// The whole file, or a throw where what was read is not what stood there.
function whole(file: string, size: number): Buffer
{
    const fd = fs.openSync(file, 'r');
    try
    {
        const buffer = Buffer.alloc(size);
        let got = 0;
        while (got < size)
        {
            const read = fs.readSync(fd, buffer, got, size - got, got);
            if (!read) break;
            got += read;
        }
        if (got !== size || fs.fstatSync(fd).size !== size) throw new Error('the file changed while it was read');
        return buffer;
    }
    finally { fs.closeSync(fd); }
}

// The lines `from` up to `end` of a file too large to read whole; a throw where they are too large or the time runs out.
function lines(file: string, from: number, end: number, tools: AwayTools): Buffer
{
    const fd = fs.openSync(file, 'r');
    try
    {
        const chunk = Buffer.alloc(DATA_CHUNK);
        const kept: Buffer[] = [];
        let size = 0;
        let line = 1;
        let at = 0;
        const keep = (part: Buffer): void =>
        {
            if (line < from || line >= end || !part.length) return;
            size += part.length;
            if (size > DATA_WHOLE_MAX) throw new Error('the lines are too large');
            kept.push(Buffer.from(part));
        };
        while (line < end)
        {
            if (tools.left() <= 0) throw new Error('no time left to read');
            const read = fs.readSync(fd, chunk, 0, chunk.length, at);
            if (!read) break;
            at += read;
            const block = chunk.subarray(0, read);
            let start = 0;
            for (let next = block.indexOf(10); next >= 0; next = block.indexOf(10, start))
            {
                keep(block.subarray(start, next + 1));
                start = next + 1;
                line += 1;
            }
            keep(block.subarray(start));
        }
        return Buffer.concat(kept);
    }
    finally { fs.closeSync(fd); }
}

const count = (value: number | undefined, absent: number): number =>
{
    if (value === undefined) return absent;
    if (!Number.isInteger(value) || value < 0) throw new Error('a part that is no number of lines');
    return value;
};

export function dataFile(file: string, asked: { offset?: number | undefined; limit?: number | undefined }, tools: AwayTools): AwayVerdict
{
    try
    {
        fs.lstatSync(file);
        const stat = fs.statSync(file);
        if (!stat.isFile()) return stop('no regular file');
        let read: Buffer;
        if (stat.size <= DATA_WHOLE_MAX) read = whole(file, stat.size);
        else
        {
            if (asked.offset === undefined && asked.limit === undefined) return { answer: 'way', way: WAY_SIZE };
            const from = count(asked.offset, 1) || 1;
            const limit = count(asked.limit, Infinity);
            if (!limit) return stop('a part of no lines');
            read = lines(file, from, from + limit, tools);
        }
        if (read.includes(0)) return stop('a file that is no text');
        return piiCounts(read.toString('utf8')).total >= PII_MIN ? stop('personal data') : PASS;
    }
    catch (error) { return stop(error instanceof Error ? error.message : 'a file that cannot be read'); }
}

export function queryWay(tokens: string[]): AwayVerdict
{
    return { answer: 'way', way: wayQuery(tokens) };
}

interface Git { verb: string; args: string[]; globals: string[]; dir: string }
// A `git` part cut at its verb; `dir` is where `-C` takes it.
function gitOf(part: Part): Git | null
{
    if (part.name !== 'git' || (part.rawName !== 'git' && !SYSTEM_DIRS.some((folder) => part.rawName === `${folder}/git`))) return null;
    const globals: string[] = [];
    let dir = part.cwd;
    let at = 0;
    for (; at < part.argv.length && (part.argv[at] as string).startsWith('-'); at += 1)
    {
        const word = part.argv[at] as string;
        globals.push(word);
        if (!['-C', '-c', '--git-dir', '--work-tree', '--exec-path', '--namespace'].includes(word)) continue;
        at += 1;
        // Where the system takes the path, through each link in front of a `..`; a path that cannot be read throws.
        if (word === '-C') dir = fs.realpathSync.native(absOf(part.argv[at] ?? '', dir));
    }
    return { verb: part.argv[at] ?? '', args: part.argv.slice(at + 1), globals, dir };
}

const flat = (parts: readonly Part[]): Part[] => parts.flatMap((part) => [...flat(part.inner), part]);

// Whether a part changes no file.
const changesNothing = (part: Part): boolean =>
{
    const git = gitOf(part);
    if (git) return DISCARD_BESIDE_GIT.includes(git.verb) && git.globals.every((word) => DISCARD_GLOBALS_OK.includes(word)) && !git.args.some((word) => DISCARD_GIT_WRITES.test(word));
    return DISCARD_BESIDE.includes(part.name) && (part.rawName === part.name || SYSTEM_DIRS.some((folder) => part.rawName === `${folder}/${part.name}`));
};

export const countedVerb = (verb: string): boolean => DISCARD_COUNTED.includes(verb);

// The discards of a command read in full, each with its folder; null where one is looped or unread, where another reader
// counted a different number of them, or where another command of the text is not one that is known to change no file.
export function discardsRead(command: string, cwd: string, counted: number): { dirs: string[]; calls: string[][] } | null
{
    try
    {
        const read = partsOf(command, cwd);
        if (!read) return null;
        const parts = flat(read);
        // A command a variable names is not known by the text.
        if (parts.some((part) => part.variable)) return null;
        const found = parts.flatMap((part) =>
        {
            const git = gitOf(part);
            return git && DISCARD_COUNTED.includes(git.verb) ? [{ part, git }] : [];
        });
        if (!found.length || found.length !== counted) return null;
        for (const { part, git } of found)
        {
            if (part.looped || !DISCARD_VERBS.includes(git.verb) || !git.globals.every((word) => DISCARD_GLOBALS_OK.includes(word))) return null;
            if (part.argv.some((word) => word.includes('\0'))) return null;
        }
        const discards = new Set(found.map(({ part }) => part));
        if (parts.some((part) => part.redirects.some((r) => !r.reads && !STREAMS.includes(r.target)) || (!discards.has(part) && !changesNothing(part)))) return null;
        return { dirs: found.map(({ git }) => git.dir), calls: found.map(({ git }) => [git.verb, ...git.args]) };
    }
    catch { return null; }
}

// One call by its verb's flags and what each verb may name.
function callStops(argv: readonly string[], cwds: readonly string[], tools: AwayTools): string | null
{
    const [verb = '', ...rest] = argv;
    const flags = DISCARD_FLAGS[verb];
    if (!DISCARD_VERBS.includes(verb) || !flags) return `git ${verb} is no discard`;
    const at = rest.indexOf('--');
    const head = at < 0 ? rest : rest.slice(0, at);
    const options = head.filter((word) => word.startsWith('-'));
    const words = head.filter((word) => !word.startsWith('-'));
    const off = options.find((word) => !flags.test(word));
    if (off) return `${off} is not on the list`;
    // `-ff` is off the list already; two words of one `f` each are the same thing.
    if (verb === 'clean' && options.filter((word) => word === '--force' || /^-[a-zA-Z]*f/.test(word)).length > 1) return 'f twice';
    if (verb === 'reset' && words.some((word) => word !== 'HEAD')) return 'a reset to another commit';
    if (verb !== 'checkout') return null;
    if (options.includes('--detach')) return at >= 0 || words.length > 1 ? 'a detach with paths' : null;
    if (at < 0 && !words.length) return 'a checkout that names nothing';
    // Without `--`, a word is a path only where it is a file git does not read as a commit.
    for (const word of words)
    {
        for (const cwd of cwds)
        {
            if (!fs.statSync(absOf(word, cwd)).isFile()) return `${word} is no file`;
            let rev = true;
            try { tools.git(cwd, ['rev-parse', '--verify', '--quiet', `${word}^{commit}`]); }
            catch { rev = false; }
            if (rev) return `${word} is a commit`;
        }
    }
    return null;
}

// A linked worktree's own folder, which names this tree's `.git` back.
const ownWorktree = (gitDir: string, top: string): boolean =>
{
    try
    {
        const named = fs.readFileSync(path.join(gitDir, 'gitdir'), 'utf8').replace(/\r?\n$/, '');
        return path.basename(named) === '.git' && !named.includes('\n') && fs.realpathSync.native(path.dirname(named)) === fs.realpathSync.native(top);
    }
    catch { return false; }
};

// Why a discard in this folder reaches past the scratchpad, else null.
function placeStops(cwd: string, overwrites: boolean, payload: Payload, tools: AwayTools): string | null
{
    const top = tools.git(cwd, ['rev-parse', '--show-toplevel']).trim();
    if (!inScratch(payload, top)) return 'a tree outside the scratchpad';
    const gitDir = tools.git(cwd, ['rev-parse', '--absolute-git-dir']).trim();
    if (!inScratch(payload, gitDir) && !ownWorktree(gitDir, top)) return 'a repository outside the scratchpad';
    // git follows a link as it writes its index.
    for (const name of ['index', 'HEAD'])
    {
        try { if (fs.lstatSync(path.join(gitDir, name)).isSymbolicLink()) return `${name} is a link`; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if (!overwrites) return null;
    // A file with a second name may be a file of the project.
    for (const name of tools.git(top, ['ls-files', '-z']).split('\0').filter(Boolean))
    {
        if (tools.left() <= 0) return 'no time left to look';
        try { const stat = fs.lstatSync(path.join(top, name)); if (stat.isFile() && stat.nlink > 1) return `${name} has a second name`; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return null;
}

export function scratchDiscard(d: { cwds: string[]; calls: string[][]; whole: boolean; payload: Payload }, tools: AwayTools): AwayVerdict
{
    try
    {
        if (!d.whole || !d.calls.length || !d.cwds.length) return stop('a command not read in full');
        if (Object.keys(process.env).some((name) => /^GIT_/i.test(name) && PRESET_STOPS.test(name))) return stop('the environment names another repository');
        const cwds = [...new Set(d.cwds)];
        for (const call of d.calls)
        {
            const why = callStops(call, cwds, tools);
            if (why) return stop(why);
        }
        const overwrites = d.calls.some((call) => call[0] !== 'clean');
        for (const cwd of cwds)
        {
            const why = placeStops(cwd, overwrites, d.payload, tools);
            if (why) return stop(why);
        }
        return PASS;
    }
    catch (error) { return stop(error instanceof Error ? error.message : 'a throw'); }
}
