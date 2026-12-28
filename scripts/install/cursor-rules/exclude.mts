// A local install's `.git/info/exclude` lines: one pair per `.mdc` file the stack wrote - a comment, then the line - so git status
// stays clean. Only an exact pair is the stack's. Every failure names itself and changes nothing; nothing here throws.
import fs from 'node:fs';
import path from 'node:path';
import { readIgnoreFile, writeAtomically, writeBlocked, reasonOf } from '../../core/ignore-file.mts';
import { joinLines } from '../../core/ignore-lines.mts';
import type { Line } from '../../core/ignore-file-types.mts';
import { CURSOR_RULE_EXT } from '../../../stack/hooks/rules-session-constants.mts';
import { ABSENT_CODE } from '../../core/ignore-file-constants.mts';
import { CONTROL_CHARACTER, EXCLUDE_COMMENT, FOLDER_RULES, GIT_ARGS, GIT_TIMEOUT_MS, GLOB_CHARACTERS, LOG } from './constants.mts';
import { isPlainName } from './plan.mts';
import type { Runtime } from './types.mts';

// `linked`: a linked worktree, whose exclude file is the main checkout's (shared).
interface Where { file: string; start: string; linked: boolean }
type Located = { where: Where } | { skip: true } | { fail: string };
// A git call's answer: its output, or why it failed. `answered`: git ran and said no (an exit status, or no git at all); false for a
// timeout, a kill or a throw. `status` and `stderr` are set only on a failure; `stderr` is read only when the caller asks for it.
type GitAnswer = { ok: true; out: string } | { ok: false; why: string; answered: boolean; status: number | null; stderr: string };
interface GitOptions { timeout?: number; stderr?: boolean; env?: NodeJS.ProcessEnv }

export function ask(rt: Runtime, cwd: string, args: readonly string[], options: GitOptions = {}): GitAnswer
{
    const label = `git ${args.join(' ')}`;
    try
    {
        const run = rt.spawnCommand('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', options.stderr ? 'pipe' : 'ignore'], ...(options.timeout === undefined ? {} : { timeout: options.timeout }), ...(options.env === undefined ? {} : { env: options.env }) });
        if (run.status === 0) return { ok: true, out: String(run.stdout) };
        const missing = run.status === null && run.error !== undefined && 'code' in run.error && run.error.code === ABSENT_CODE;
        return { ok: false, why: run.status === null ? `${label} did not answer` : `${label} exited with status ${run.status}`, answered: run.status !== null || missing, status: run.status, stderr: String(run.stderr ?? '') };
    }
    catch (err) { return { ok: false, why: `${label} failed: ${reasonOf(err)}`, answered: false, status: null, stderr: '' }; }
}

// The project's folder gets a backslash before a character a pattern reads as a glob.
const startOf = (prefix: string): string => `/${prefix.replace(GLOB_CHARACTERS, '\\$&')}${FOLDER_RULES}/`;

// The exclude file and the line start of this project, built from its real root. Not a repository: skip.
function locate(projectRoot: string, rt: Runtime): Located
{
    let root: string;
    try { root = fs.realpathSync.native(projectRoot); }
    catch (err) { return { fail: `the project folder could not be resolved: ${reasonOf(err)}` }; }
    const inside = ask(rt, root, GIT_ARGS.inside, { timeout: GIT_TIMEOUT_MS });
    if (!inside.ok) return inside.answered ? { skip: true } : { fail: inside.why };
    if (inside.out.trim() !== 'true') return { skip: true };
    // A linked worktree shares the main checkout's exclude file, whose pairs the main's run owns: this run adds to it and removes none.
    const dirs = ask(rt, root, GIT_ARGS.dirs, { timeout: GIT_TIMEOUT_MS });
    if (!dirs.ok) return { fail: dirs.why };
    const [gitDir, commonDir] = dirs.out.split(/\r?\n/);
    if (!gitDir || !commonDir) return { fail: 'git gave no repository folder' };
    // Real paths: git prints one of the two relative through a link in `.git`, or from a subfolder, and the other real.
    let linked: boolean;
    try { linked = fs.realpathSync.native(path.resolve(root, gitDir)) !== fs.realpathSync.native(path.resolve(root, commonDir)); }
    catch (err) { return { fail: `the repository folder could not be resolved: ${reasonOf(err)}` }; }
    const exclude = ask(rt, root, GIT_ARGS.exclude, { timeout: GIT_TIMEOUT_MS });
    if (!exclude.ok) return { fail: exclude.why };
    const prefix = ask(rt, root, GIT_ARGS.prefix, { timeout: GIT_TIMEOUT_MS });
    if (!prefix.ok) return { fail: prefix.why };
    const given = exclude.out.replace(/\r?\n$/, '');
    const folder = prefix.out.replace(/\r?\n$/, '');
    if (!given) return { fail: 'git gave no exclude path' };
    if (CONTROL_CHARACTER.test(folder)) return { fail: 'the project\'s path from the repository top holds a control character' };
    return { where: { file: path.resolve(root, given), start: startOf(folder), linked } };
}

// The pairs of this project: the index of the comment line and the rule name. The pattern line is the next one.
function ownPairs(lines: readonly Line[], start: string): { at: number; name: string }[]
{
    const pairs: { at: number; name: string }[] = [];
    for (let at = 0; at + 1 < lines.length; at++)
    {
        const line = (lines[at + 1] as Line).text;
        if ((lines[at] as Line).text !== EXCLUDE_COMMENT || !line.startsWith(start) || !line.endsWith(CURSOR_RULE_EXT)) continue;
        const name = line.slice(start.length, -CURSOR_RULE_EXT.length);
        if (isPlainName(name)) pairs.push({ at, name });
    }
    return pairs;
}

// The names of this project's own pairs and the start of their lines; null where there is no repository or the file could not be read.
function ownNames(o: { projectRoot: string; rt: Runtime }): { names: string[]; start: string } | null
{
    const found = locate(o.projectRoot, o.rt);
    if (!('where' in found)) return null;
    const read = readIgnoreFile(found.where.file);
    if ('fail' in read) return null;
    return { names: ownPairs(read.lines, found.where.start).map((pair) => pair.name), start: found.where.start };
}

export function ownExcludes(o: { projectRoot: string; rt: Runtime }): string[] | null
{
    return ownNames(o)?.names ?? null;
}

// The same pairs with the line each has in the exclude file, `/<prefix>.cursor/rules/<name>.mdc`. Read only.
export function ownExcludeLines(o: { projectRoot: string; rt: Runtime }): { name: string; line: string }[] | null
{
    const own = ownNames(o);
    return own === null ? null : own.names.map((name) => ({ name, line: `${own.start}${name}${CURSOR_RULE_EXT}` }));
}

// Brings this project's own pairs to `want`: a pair whose name left goes, a name with no pair gets one.
// `nameLeft`: in a linked worktree, the pairs this run leaves are named once (the uninstall asks for it).
export function syncExcludes(o: { projectRoot: string; rt: Runtime; want: string[]; log: (line: string) => void; nameLeft?: boolean }): void
{
    const found = locate(o.projectRoot, o.rt);
    if ('skip' in found) return;
    if ('fail' in found) { o.log(LOG.excludeFailed(found.fail)); return; }
    const { file, start, linked } = found.where;
    const read = readIgnoreFile(file);
    if ('fail' in read) { o.log(LOG.excludeFailed(read.fail)); return; }
    const want = new Set<string>();
    for (const name of o.want)
    {
        if (isPlainName(name)) want.add(name);
        else o.log(LOG.badName(name));
    }
    const own = ownPairs(read.lines, start);
    // In a linked worktree the pairs are the main checkout's too, so none is taken out here.
    const gone = new Set(linked ? [] : own.filter((pair) => !want.has(pair.name)).flatMap((pair) => [pair.at, pair.at + 1]));
    const left = linked && o.nameLeft === true ? own.filter((pair) => !want.has(pair.name)) : [];
    if (left.length) o.log(LOG.excludeShared(left.map((pair) => `${start}${pair.name}${CURSOR_RULE_EXT}`)));
    const have = new Set(own.map((pair) => pair.name));
    const added = [...want].filter((name) => !have.has(name));
    if (!gone.size && !added.length) return;
    const blocked = writeBlocked(file, read);
    if (blocked !== null) { o.log(LOG.excludeFailed(blocked)); return; }
    const kept = read.lines.filter((_line, at) => !gone.has(at));
    const last = kept[kept.length - 1];
    if (added.length && last !== undefined && last.end === '') kept[kept.length - 1] = { text: last.text, end: read.eol };
    for (const name of added) kept.push({ text: EXCLUDE_COMMENT, end: read.eol }, { text: `${start}${name}${CURSOR_RULE_EXT}`, end: read.eol });
    const text = joinLines(kept);
    try
    {
        writeAtomically(file, text, read.mode);
    }
    catch (err) { o.log(LOG.excludeFailed(reasonOf(err))); }
}
