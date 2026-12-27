// away-acts-reads.mts - a plain read outside the workspace, and a program that gets an outside path: the whole call, each command
// of it that reaches outside. The rules for one command are away-acts-part.mts.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { absOf, fillsOf, globbed, under } from './away-acts-lands.mts';
import { folderWalk, includes, judgePart, UNREAD, type Judged } from './away-acts-part.mts';
import { partsOf } from './away-acts-parts.mts';
import { credentialPlace, realAhead, scratchRoot } from './away-acts-places.mts';
import {
    CODE_FLAGS, CODE_PATH, CODE_QUOTED, CONTENT_READERS, INTERPRETER_NAMES, LIST_READERS, NAMES_NOTHING, OWN_RULE, PATHLESS_OK, PIPE_OK, PROGRAM_KEY,
    SEARCH_PATTERN_MAX, SHELL_NAMES, STREAMS, SYSTEM_DIRS, wayProgram,
} from './away-acts-reads-constants.mts';
import type { AwayTools, AwayVerdict, Part, Payload, ReadCtx } from './away-acts-types.mts';
import { regSecret, windowsWord } from './away-acts-windows.mts';
import { credentialByName } from './guard-secret-value-command.mts';

export { landsIn } from './away-acts-lands.mts';
export { partRead } from './away-acts-part.mts';

const stop = (why: string): AwayVerdict => ({ answer: 'stop', why });
const READERS: readonly string[] = [...LIST_READERS, ...CONTENT_READERS, ...PIPE_OK, ...PATHLESS_OK];
const NEVER_PROGRAM: ReadonlySet<string> = new Set([...READERS, ...OWN_RULE]);
const tilde = (word: string, home: string): string => (word === '~' || word.startsWith('~/') ? `${home}${word.slice(1)}` : word);
const fold = (file: string): string => (process.platform === 'darwin' || process.platform === 'win32' ? file.toLowerCase() : file);
const realOr = (file: string): string => { try { return fs.realpathSync.native(file); } catch { return path.resolve(file); } };
const flat = (parts: readonly Part[]): Part[] => parts.flatMap((part) => [...flat(part.inner), part]);

// What a judgement of one call knows of its places. A path is inside only where the typed one and the real one both are.
export function readCtx(payload: Payload, root: string, home: string, hits: readonly string[]): ReadCtx
{
    const scratch = scratchRoot(payload);
    const roots = [root, scratch].filter(Boolean);
    const real = roots.map(realOr);
    const typed = [...roots.map((one) => path.resolve(one)), ...real];
    const inside = (abs: string): boolean =>
    {
        try { const lands = realAhead(abs); return typed.some((one) => under(path.resolve(abs), one)) && real.some((one) => under(lands, one)); }
        catch { return false; }
    };
    return {
        root, scratch, home: home || os.homedir(), hits,
        outside: (abs) => abs !== '/dev/null' && !inside(abs),
        shared: (abs) => credentialByName(abs),
        opened: () => false,
    };
}

// The words of one command that can name a path: an operand, the value of `--flag=value` and of a glued `-o/path`, and for an
// interpreter each path its code holds.
function words(part: Part): string[]
{
    const out: string[] = [];
    for (const word of part.argv)
    {
        const value = /^--?[^=]*=(.*)$/s.exec(word);
        const glued = /^-[A-Za-z]((?:[~/]|\.\.?\/).*)$/s.exec(word);
        if (value) out.push((value[1] as string));
        else if (glued) out.push(glued[1] as string);
        else if (!word.startsWith('-')) out.push(word);
    }
    if (!INTERPRETER_NAMES.test(part.name)) return out;
    const code = [part.fed, ...part.argv.filter((_word, i) => CODE_FLAGS.test(part.argv[i - 1] ?? ''))].join('\n');
    for (const found of code.matchAll(CODE_QUOTED)) out.push(found[2] as string);
    for (const found of code.matchAll(CODE_PATH)) out.push(found[0]);
    return out;
}

// A word as a path. For a program on no list an absolute one is a path only where its first folder is there: `/CN=x` names none.
function pathOf(word: string, cwd: string, home: string, listed: boolean): string | null
{
    const named = tilde(word.replace(/^@/, ''), home);
    if (!named || named.includes(UNREAD)) return null;
    if (!listed && path.isAbsolute(named))
    {
        const top = path.parse(named).root;
        const first = named.slice(top.length).split(/[\\/]/)[0] ?? '';
        if (first && !/[*?[]/.test(first) && !fs.existsSync(`${top}${first}`)) return null;
    }
    return absOf(named, cwd);
}

const pathsOf = (part: Part, ctx: ReadCtx): string[] => words(part).flatMap((word) => pathOf(word, part.cwd, ctx.home, NEVER_PROGRAM.has(part.name)) ?? []);
// `/usr/libexec/x` letter by letter is `x`, save where `x` writes, sends or removes.
const systemNamed = (part: Part): boolean => !OWN_RULE.includes(part.name) && SYSTEM_DIRS.some((dir) => part.rawName === `${dir}/${part.name}`);
// The program's own file, where it is named by a path that is not its bare name.
const program = (part: Part): string[] => (part.rawName.includes('/') && !systemNamed(part) ? [absOf(part.rawName, part.cwd)] : []);

interface Call
{
    ctx: ReadCtx; tools: AwayTools; filled: string[]; named: Set<string>; way: string; programs: Set<Part>; key: string;
    outside: boolean;       // a command of the call reached outside
    brought: boolean;       // the call takes content from outside and writes it: every other command of it is a reader
    bringer: Part | null;   // the one command that writes it, where one alone does
    copied: string[];       // where a folder or a link is copied to, so no other command reads under it
}

// A reader with no file operand reads the folder it runs in: `ls`, and a recursive `grep`, whose first operand is its pattern.
// `git` and `find` read from that folder whatever they name.
function readsFolder(part: Part): boolean
{
    if (NAMES_NOTHING.includes(part.name)) return false;
    if (part.name === 'git' || part.name === 'find') return true;
    const flags = part.argv.filter((word) => word.startsWith('-'));
    const operands = part.argv.filter((word) => !word.startsWith('-'));
    const pattern = ['grep', 'rg', 'sed'].includes(part.name) && !flags.some((word) => word === '-e' || word === '-f') ? 1 : 0;
    if (operands.length > pattern) return false;
    return !part.piped || part.name === 'rg' || flags.some((word) => /^-[A-Za-z]*[rR]|^--(?:dereference-)?recursive$/.test(word));
}

const overlaps = (one: string, other: string): boolean => under(one, other) || under(other, one);
const where = (file: string): string =>
{
    const at = file.search(/[*?]/);
    return fold(realAhead(path.resolve(at < 0 ? file : file.slice(0, file.lastIndexOf('/', at)) || '/')));
};
// A folder or a link brought in can name any file, so nothing that reads may reach into it, from under it or from above it.
function reachesCopied(part: Part, call: Call): boolean
{
    const words = NAMES_NOTHING.includes(part.name) ? [] : pathsOf(part, call.ctx);
    const files = [...words, ...part.redirects.filter((r) => !STREAMS.includes(r.target)).map((r) => absOf(r.target, part.cwd))];
    if (readsFolder(part)) files.push(part.cwd);
    try { return files.some((file) => call.copied.some((dest) => overlaps(where(file), dest))); }
    catch { return true; }
}

const follows = (part: Part): boolean => !part.rawName || READERS.includes(part.name) || ['cd', 'find', 'git'].includes(part.name) || windowsWord(part.name);

const folderOrLink = (source: string): boolean =>
{
    try { const file = source.replace(/(?<=.)\/+$/, ''); return fs.lstatSync(file).isSymbolicLink() || fs.statSync(source).isDirectory(); }
    catch { return true; }
};
// Where this `cp` put a folder or a link, else null.
function broughtFolder(part: Part, call: Call): string | null
{
    const words = part.argv.filter((word) => !word.startsWith('-'));
    const sources = words.slice(0, -1).flatMap((word) => globbed(word, part.cwd, call.tools.left) ?? ['']);
    return sources.some(folderOrLink) ? where(absOf(words[words.length - 1] ?? '.', part.cwd)) : null;
}

// Whether the call takes content from outside and writes it anywhere, asked before one command is judged: the order of two
// commands of a pipe or a loop says nothing about which runs first.
function bringIn(all: readonly Part[], call: Call): void
{
    const writers = all.filter((part) => part.name === 'cp' || part.redirects.some((r) => !r.reads && !STREAMS.includes(r.target)));
    if (!writers.length || !all.some((part) => touches(part, call))) return;
    call.brought = true;
    call.bringer = writers.length === 1 ? (writers[0] as Part) : null;
    for (const part of writers) { const folder = part.name === 'cp' ? broughtFolder(part, call) : null; if (folder) call.copied.push(folder); }
}

function touches(part: Part, call: Call): boolean
{
    const { ctx } = call;
    if (part.argv.some((word) => word.includes(UNREAD)) || part.redirects.some((r) => r.target === UNREAD)) return true;
    const paths = [...pathsOf(part, ctx), ...program(part), ...part.redirects.map((r) => absOf(r.target, part.cwd))];
    if (paths.some((file) => call.filled.some((dest) => path.resolve(file) === dest || path.resolve(file).startsWith(`${dest}${path.sep}`)))) return true;
    return ctx.outside(part.cwd) || paths.some((file) => ctx.outside(file));
}

// A program on no list with a path outside: it never runs on the files themselves. Where it could run on a copy, say so once.
function programRule(part: Part, call: Call): 'pass' | 'way' | 'stop'
{
    const { ctx, tools } = call;
    // With no scratchpad there is no copy to run on, so there is no other way to name.
    if (!ctx.scratch || !part.rawName|| part.rawName.includes(UNREAD) || ctx.outside(part.cwd)) return 'stop';
    if (part.argv.some((word) => word.includes(UNREAD)) || part.redirects.some((r) => r.target === UNREAD)) return 'stop';
    if (program(part).some((file) => ctx.outside(file))) return 'stop';
    if (INTERPRETER_NAMES.test(part.name) && !part.fed && !part.argv.some((word) => CODE_FLAGS.test(word)))
    {
        const script = part.argv.find((word) => !word.startsWith('-'));
        if (script !== undefined && ctx.outside(absOf(script, part.cwd))) return 'stop';
    }
    call.programs.add(part);
    let closed = false;
    const outside = [...pathsOf(part, ctx), ...part.redirects.map((r) => absOf(r.target, part.cwd))].filter((file) => ctx.outside(file));
    for (const word of outside)
    {
        for (const file of globbed(word, part.cwd) ?? [UNREAD])
        {
            if (file === UNREAD) return 'stop';
            if (ctx.opened(file)) continue;
            closed = true;
            if (credentialPlace(file, ctx.shared)) return 'stop';
            if (fs.statSync(file).isDirectory() && folderWalk(file, { include: [], exclude: [], excludeDir: [], follow: true }, ctx, tools) !== 'plain') return 'stop';
        }
    }
    return closed || !outside.length ? 'way' : 'pass';
}

// One command of the call: null where it may go on, else why it stops.
function judged(part: Part, before: readonly Part[], call: Call): string | null
{
    const { ctx, tools } = call;
    const reads = READERS.includes(part.name);
    // A variable names it: the program rule, whatever it reaches, and never a pass.
    if (part.variable)
    {
        if (call.brought || OWN_RULE.includes(part.name) || programRule(part, call) === 'stop') return 'a program a variable names';
        call.way ||= wayProgram(ctx.scratch);
        call.key ||= `${PROGRAM_KEY}${part.text}`;
        call.outside ||= touches(part, call);
        return null;
    }
    // It names no path, so nothing below would look at it.
    if (regSecret(part)) return 'a registry key that holds saved passwords';
    if (call.brought && part !== call.bringer && !follows(part)) return `${part.name} beside content that is copied in`;
    if (call.copied.length && part !== call.bringer && reachesCopied(part, call)) return 'a read under a copied folder or link';
    const reaches = touches(part, call);
    // Beside a copy every command is judged, the ones that reach no further than the workspace and the scratchpad included.
    if (!reaches && !call.brought)
    {
        // A shell's script is not in the text, so nothing says what it opens.
        return !reads && [part.name, ...part.argv].some((word) => SHELL_NAMES.includes(word)) ? 'a shell script nobody can read' : null;
    }
    if (reaches)
    {
        call.outside = true;
        for (const file of [...pathsOf(part, ctx), ...program(part), ...part.redirects.map((r) => absOf(r.target, part.cwd))])
        {
            if (tools.left() <= 0) return 'out of time';
            for (const one of globbed(file, part.cwd, tools.left) ?? []) call.named.add(fold(realOr(one)));
            if (/[*?]/.test(file)) call.named.add(fold(realOr(file.slice(0, file.search(/[*?]/)).replace(/\/[^/]*$/, ''))));
        }
    }
    if ((part.name === 'cd' || !part.rawName) && !part.redirects.length) return null;
    const verdict: Judged = judgePart(part, before, ctx, tools);
    const writes = part.redirects.filter((r) => !r.reads && !STREAMS.includes(r.target));
    if (part.name === 'cp') call.filled.push(...fillsOf([part]).map((fill) => fill.dest));
    else for (const r of writes) call.filled.push(path.resolve(part.cwd, r.target));
    if (verdict === 'plain') return null;
    if (verdict !== 'other') { call.way ||= verdict.way; return null; }
    if (NEVER_PROGRAM.has(part.name) || !part.rawName) return `${part.name || 'a redirect'} is no plain read`;
    const run = programRule(part, call);
    if (run === 'stop') return `${part.name} reaches outside`;
    if (run === 'way') { call.way ||= wayProgram(ctx.scratch); call.key ||= `${PROGRAM_KEY}${part.text}`; }
    return null;
}

function shell(command: string, cwd: string, ctx: ReadCtx, tools: AwayTools, strict: boolean): AwayVerdict
{
    const parts = partsOf(command, cwd);
    if (!parts) return stop('a command that cannot be read in full');
    const all = flat(parts);
    const call: Call = { ctx, tools, filled: [], named: new Set(), way: '', programs: new Set(), key: '', outside: false, brought: false, bringer: null, copied: [] };
    bringIn(all, call);
    for (const [i, part] of all.entries())
    {
        if (tools.left() <= 0) return stop('out of time');
        const why = judged(part, all.slice(0, i), call);
        if (why) return stop(why);
    }
    // The guard reads the command its own way: a path it found that no command here names was not judged.
    if (ctx.hits.some((hit) => !call.named.has(fold(realOr(hit))))) return stop('a path no command names');
    if (call.way) return { answer: 'way', way: call.way, ...(call.key ? { unless: `${PROGRAM_KEY}${command}`, note: `${PROGRAM_KEY}${command}` } : {}) };
    // The guard blocked a program, so a pass must be about that program.
    if (strict && all.some((part) => INTERPRETER_NAMES.test(part.name) && !call.programs.has(part))) return stop('the program was not judged');
    return { answer: 'pass' };
}

// A Grep from a folder is a walk of it; a Read is one file; a Glob gives names alone.
function searched(tool: string, input: Record<string, unknown>, cwd: string, ctx: ReadCtx, tools: AwayTools): AwayVerdict
{
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    // A pattern of this length is nobody's, and each search over one would take the square of it.
    if ([input.glob, input.pattern].some((value) => text(value).length > SEARCH_PATTERN_MAX)) return stop('a pattern too long');
    if (tool === 'Glob') return { answer: 'pass' };
    const named = text(tool === 'Read' ? input.file_path : input.path);
    if (tool === 'Read' && !named) return stop('a Read of no file');
    const file = absOf(tilde(named || cwd, ctx.home), cwd);
    if (tool === 'Grep' && fs.statSync(file).isDirectory())
    {
        const walk = folderWalk(file, { include: includes([text(input.glob)]), exclude: [], excludeDir: [], follow: false }, ctx, tools);
        if (walk !== 'plain') return walk === 'other' ? stop('a place') : { answer: 'way', way: walk.way };
    }
    return credentialPlace(file, ctx.shared) ? stop('a credential place') : { answer: 'pass' };
}

export function outsideRead(tool: string, input: Record<string, unknown>, cwd: string, ctx: ReadCtx, tools: AwayTools): AwayVerdict
{
    if (tool === 'Read' || tool === 'Grep' || tool === 'Glob') return searched(tool, input, cwd, ctx, tools);
    if (tool !== 'Bash' || typeof input.command !== 'string') return stop(`${tool} is not read`);
    return shell(input.command, cwd, ctx, tools, false);
}

export function programOutside(command: string, cwd: string, ctx: ReadCtx, tools: AwayTools): AwayVerdict
{
    return shell(command, cwd, ctx, tools, true);
}
