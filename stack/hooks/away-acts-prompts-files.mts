// away-acts-prompts-files.mts - the deletes and writes of a permission prompt: in the scratchpad by where each path lands, and in
// the project for files git holds as they stand, or that the run itself made.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { PRESET_STOPS } from './away-acts-constants.mts';
import { noFilters } from './away-acts-git.mts';
import { absOf, fillsOf, folded, isDir, landsIn, under } from './away-acts-lands.mts';
import { folderWalk, judgePart, outsideData, UNREAD } from './away-acts-part.mts';
import { credentialPlace } from './away-acts-places.mts';
import {
    CLEAN_SWITCHES, GIT_RM_FLAGS, GUARD_READS_RE, MKDIR_FLAGS, MOVE_FLAGS, NESTED_MAX, PATHSPEC_SIGN, RM_FLAGS, RM_RECURSES, SLEEP_MAX, TAR_BARE, TAR_CLUSTER, TRACKED_MAX,
} from './away-acts-prompts-constants.mts';
import type { PromptKind, PromptPart } from './away-acts-prompts-types.mts';
import { COPY_RECURSES, GIT_QUIET } from './away-acts-reads-constants.mts';
import { alwaysAsks, runMadeDelete, startsSomething } from './run-made.mts';

const NO: PromptKind = { kind: 'no' };
const FINE: PromptKind = { kind: 'fine' };
const DELETE: PromptKind = { kind: 'delete' };
const realOr = (file: string): string => { try { return fs.realpathSync.native(file); } catch { return ''; } };
const lstatOf = (file: string): fs.Stats | null => fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;
const dotted = (abs: string): boolean => abs.split(/[\\/]/).includes('..');
const guardReads = (file: string): boolean => GUARD_READS_RE.test(file.replace(/\\/g, '/'));

// The words as flags and operands; null where a flag is not on the list.
function words(argv: readonly string[], flag: RegExp): { flags: string[]; operands: string[] } | null
{
    const out = { flags: [] as string[], operands: [] as string[] };
    let ended = false;
    for (const word of argv)
    {
        if (word.includes(UNREAD)) return null;
        if (!ended && word === '--') { ended = true; continue; }
        if (ended || !word.startsWith('-') || word === '-') { out.operands.push(word); continue; }
        if (!flag.test(word)) return null;
        out.flags.push(word);
    }
    return out;
}

// A delete that stays in the scratchpad. A link named with no slash behind it goes itself, not what it points to.
function scratchGone(word: string, at: PromptPart): boolean
{
    const abs = absOf(word, at.part.cwd);
    if (dotted(abs)) return false;
    if (!lstatOf(path.resolve(abs))?.isSymbolicLink()) return landsIn(abs, at.before, at.ctx);
    // Its folder is judged by a name beside it that nothing holds.
    return !/[\\/]$/.test(word) && landsIn(path.join(path.dirname(path.resolve(abs)), '.judged-link'), at.before, at.ctx);
}

// The path in the project by the real folder it stands in; '' where it is the project itself, outside it, or in git's folder.
function inProject(word: string, at: PromptPart): string
{
    const abs = absOf(word, at.part.cwd);
    if (dotted(abs) || !at.ctx.root) return '';
    const whole = path.resolve(abs);
    const folder = realOr(path.dirname(whole));
    const root = realOr(at.ctx.root);
    if (!folder || !root) return '';
    const real = path.join(folder, path.basename(whole));
    if (real === root || !under(real, root) || real.toLowerCase().split(/[\\/]/).includes('.git')) return '';
    // A link with a slash behind it names what it points to.
    if (/[\\/]$/.test(word) && lstatOf(real)?.isSymbolicLink()) return '';
    return guardReads(path.relative(root, real)) || alwaysAsks(real) || startsSomething(real) ? '' : real;
}

// Whether a folder holds a repository of its own somewhere, which the outer git says nothing of.
function nested(dir: string, at: PromptPart): boolean
{
    const queue = [dir];
    let looked = 0;
    for (let folder = queue.pop(); folder !== undefined; folder = queue.pop())
    {
        if (at.tools.left() <= 0) return true;
        for (const item of fs.readdirSync(folder, { withFileTypes: true }))
        {
            if (++looked > NESTED_MAX || item.name.toLowerCase() === '.git') return true;
            if (item.isDirectory()) queue.push(path.join(folder, item.name));
        }
    }
    return false;
}

// Whether git holds the file, or the folder and each file in it, as it stands on disk: tracked, no change, nothing staged,
// nothing ignored or new, no filter that could give the committed text for another one.
function held(real: string, at: PromptPart): boolean
{
    // A preset name can point git at another repository or index.
    if (preset(/^GIT_/i)) return false;
    try
    {
        const folder = path.dirname(real);
        const name = path.basename(real);
        const quiet = [...GIT_QUIET, ...CLEAN_SWITCHES, ...noFilters(folder, at.tools)];
        const rows = at.tools.git(folder, [...quiet, 'ls-files', '-v', '-s', '-z', '--', name]).split('\0').filter(Boolean);
        // `H` alone: a lower-case mark or `S` is a file git was told not to look at, and 160000 is a repository of its own.
        if (!rows.length || rows.length > TRACKED_MAX || !rows.every((row) => row.startsWith('H ') && !row.startsWith('H 160000 '))) return false;
        const files = rows.map((row) => row.slice(row.indexOf('\t') + 1));
        if (files.some((file) => guardReads(file) || alwaysAsks(path.join(folder, file)) || startsSomething(path.join(folder, file)))) return false;
        const attributes = at.tools.git(folder, [...quiet, 'check-attr', '-z', 'filter', '--', ...files]).split('\0');
        if (files.some((_file, i) => attributes[i * 3 + 2] !== 'unspecified')) return false;
        if (at.tools.git(folder, [...quiet, 'status', '--porcelain=v1', '-z', '--ignored', '--untracked-files=all', '--', name]) !== '') return false;
        return !lstatOf(real)?.isDirectory() || !nested(real, at);
    }
    catch { return false; }
}

function remove(at: PromptPart): PromptKind
{
    const read = words(at.part.argv, RM_FLAGS);
    if (!read?.operands.length) return NO;
    const recurses = read.flags.some((flag) => RM_RECURSES.test(flag));
    for (const word of read.operands)
    {
        if (scratchGone(word, at)) continue;
        const real = inProject(word, at);
        if (!real) return NO;
        const folder = Boolean(lstatOf(real)?.isDirectory());
        if (folder && !recurses) return NO;
        if (!held(real, at) && (folder || !runMadeDelete(at.payload, real))) return NO;
        at.project.deletes = true;
    }
    return DELETE;
}

function gitRemove(at: PromptPart): PromptKind
{
    const read = words(at.part.argv.slice(1), GIT_RM_FLAGS);
    if (!read?.operands.length) return NO;
    const recurses = read.flags.includes('-r');
    for (const word of read.operands)
    {
        const real = PATHSPEC_SIGN.test(word) ? '' : inProject(word, at);
        if (!real || (lstatOf(real)?.isDirectory() && !recurses) || !held(real, at)) return NO;
        at.project.deletes = true;
    }
    return DELETE;
}

function move(at: PromptPart): PromptKind
{
    const read = words(at.part.argv, MOVE_FLAGS);
    if (!read || read.operands.length < 2) return NO;
    const sources = read.operands.slice(0, -1).map((word) => absOf(word, at.part.cwd));
    const dest = absOf(read.operands[read.operands.length - 1] as string, at.part.cwd);
    if (!sources.every((source) => landsIn(source, at.before, at.ctx))) return NO;
    if (!isDir(dest)) return sources.length === 1 && landsIn(dest, at.before, at.ctx) ? FINE : NO;
    const scratch = Boolean(at.ctx.scratch) && realOr(dest) === realOr(at.ctx.scratch) && !lstatOf(path.resolve(dest))?.isSymbolicLink();
    if (!scratch && !landsIn(dest, at.before, at.ctx)) return NO;
    return sources.every((source) => landsIn(path.join(dest, path.basename(source)), at.before, at.ctx)) ? FINE : NO;
}

// `mkdir`, `touch` and `rmdir`: each operand lands in the scratchpad; an empty folder of the project may go too.
function make(at: PromptPart): PromptKind
{
    const { name, argv } = at.part;
    const flags = argv.filter((word) => word.startsWith('-'));
    const operands = argv.filter((word) => !word.startsWith('-'));
    if (!operands.length || argv.some((word) => word.includes(UNREAD))) return NO;
    if (name === 'mkdir' ? !flags.every((flag) => MKDIR_FLAGS.includes(flag)) : flags.length > 0) return NO;
    // With -p the command makes the folders above its own target.
    const before = flags.includes('-p') ? [...at.before, at.part] : at.before;
    const fits = operands.every((word) =>
    {
        const abs = absOf(word, at.part.cwd);
        if (landsIn(abs, before, at.ctx)) return true;
        const real = name === 'rmdir' ? inProject(word, at) : '';
        return Boolean(real && lstatOf(real)?.isDirectory());
    });
    return fits ? FINE : NO;
}

interface Tar { mode: string; archive: string; dir: string | null; operands: string[] }

// The words of a `tar` by the closed forms; null where one is on none. `-C` stands once and before each operand, since several
// add up and each acts on what follows it.
function tarWords(argv: readonly string[]): Tar | null
{
    const out: Tar = { mode: '', archive: '', dir: null, operands: [] };
    for (let i = 0; i < argv.length; i += 1)
    {
        const word = argv[i] as string;
        if (word.includes(UNREAD)) return null;
        const long = /^--(file|exclude)(?:=(.*))?$/s.exec(word);
        const cluster = word.startsWith('--') ? '' : word.replace(/^-/, '');
        if (TAR_BARE.includes(word)) out.mode += word === '--create' ? 'c' : word === '--extract' ? 'x' : '';
        else if (long)
        {
            const value = long[2] ?? argv[++i];
            if (value === undefined || value.includes(UNREAD)) return null;
            if (long[1] === 'file') { if (out.archive) return null; out.archive = value; }
        }
        else if (word === '-C') { if (out.dir !== null || out.operands.length) return null; out.dir = argv[++i] ?? ''; if (!out.dir || out.dir.includes(UNREAD)) return null; }
        else if (word === '-f' || (cluster && (word.startsWith('-') || i === 0) && TAR_CLUSTER.test(cluster)))
        {
            out.mode += cluster.replace(/[^cx]/g, '');
            const at = cluster.indexOf('f');
            if (at < 0) continue;
            // What follows `f` in a cluster names the archive.
            if (at !== cluster.length - 1 || out.archive) return null;
            out.archive = argv[++i] ?? '';
        }
        else if (word.startsWith('-')) return null;
        else out.operands.push(word);
    }
    // A colon names another host, and `@` adds the files of an archive.
    if (!/^[cx]$/.test(out.mode) || !out.archive || out.archive === '-' || /[:\0]|^@/.test(out.archive) || out.operands.some((word) => word.startsWith('@'))) return null;
    return out;
}

// Whether a folder or a file may be read into a copy: a walk that meets a credential place gets its way.
function takenIn(abs: string, at: PromptPart): PromptKind
{
    if (isDir(abs))
    {
        const walk = folderWalk(abs, { include: [], exclude: [], excludeDir: [], follow: false }, at.ctx, at.tools);
        if (walk !== 'plain') return walk === 'other' ? NO : { kind: 'way', way: walk.way };
    }
    return credentialPlace(abs, at.ctx.shared) || (!isDir(abs) && outsideData(abs, at.ctx)) ? NO : FINE;
}

// A name of the hook's own environment that hands the program more options, or another repository.
const preset = (names: RegExp): boolean => Object.entries(process.env).some(([name, value]) => Boolean(value) && names.test(name) && PRESET_STOPS.test(name));

// An archive of the scratchpad unpacked into a folder of it that holds nothing: a member may be a link, and a later member or
// call writes through one that stands there.
function unpacks(archive: string, dir: string, at: PromptPart): boolean
{
    if (!landsIn(archive, at.before, at.ctx) || !landsIn(dir, at.before, at.ctx) || credentialPlace(archive, at.ctx.shared)) return false;
    const folder = path.resolve(dir);
    if (fillsOf(at.before).some((fill) => under(folded(fill.dest), folded(folder)))) return false;
    try { return fs.readdirSync(folder).length === 0; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}

function tar(at: PromptPart): PromptKind
{
    const read = preset(/^TAR_/i) ? null : tarWords(at.part.argv);
    if (!read) return NO;
    const dir = read.dir === null ? at.part.cwd : absOf(read.dir, at.part.cwd);
    const archive = absOf(read.archive, at.part.cwd);
    if (read.mode === 'x') return unpacks(archive, dir, at) ? FINE : NO;
    if (!read.operands.length || !landsIn(archive, at.before, at.ctx)) return NO;
    const taken = read.operands.map((word) => takenIn(absOf(word, dir), at));
    return taken.find((one) => one.kind === 'way') ?? (taken.every((one) => one.kind === 'fine') ? FINE : NO);
}

// `cp` into the scratchpad by the reader's own rule; a recursive one that would open a credential place gets the walk's way.
function copy(at: PromptPart): PromptKind
{
    if (judgePart(at.part, at.before, at.ctx, at.tools) === 'plain') return FINE;
    if (!at.part.argv.some((word) => /^-[a-zA-Z]+$/.test(word) && COPY_RECURSES.test(word))) return NO;
    for (const word of at.part.argv.filter((one) => !one.startsWith('-') && !one.includes(UNREAD)).slice(0, -1))
    {
        const source = absOf(word, at.part.cwd);
        if (!isDir(source) || fillsOf(at.before).length) continue;
        const walk = folderWalk(source, { include: [], exclude: [], excludeDir: [], follow: true }, at.ctx, at.tools);
        if (walk !== 'plain' && walk !== 'other') return { kind: 'way', way: walk.way };
    }
    return NO;
}

const sleep = (at: PromptPart): PromptKind =>
    (at.part.argv.length === 1 && /^\d+$/.test(at.part.argv[0] as string) && Number(at.part.argv[0]) <= SLEEP_MAX ? FINE : NO);

const HANDLERS: Readonly<Record<string, (at: PromptPart) => PromptKind>> = { rm: remove, mv: move, mkdir: make, touch: make, rmdir: make, tar, cp: copy, sleep };

// What a command that deletes or writes is; null for a command with no rule here.
export function fileKind(at: PromptPart): PromptKind | null
{
    const { name, argv } = at.part;
    if (name === 'git' && argv[0] === 'rm') return gitRemove(at);
    return Object.prototype.hasOwnProperty.call(HANDLERS, name) ? (HANDLERS[name] as (one: PromptPart) => PromptKind)(at) : null;
}
