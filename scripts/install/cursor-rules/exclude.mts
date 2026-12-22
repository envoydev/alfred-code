// A local install's `.git/info/exclude` lines: one pair per `.mdc` file the stack wrote - a comment, then the line - so git status
// stays clean. Only an exact pair is the stack's. Every failure names itself and changes nothing; nothing here throws.
import fs from 'node:fs';
import path from 'node:path';
import { ABSENT_CODE, CONTROL_CHARACTER, EXCLUDE_COMMENT, GIT_ARGS, GIT_TIMEOUT_MS, GLOB_CHARACTERS, LOG, TEMP_SUFFIX } from './constants.mts';
import { isPlainName } from './plan.mts';
import type { Runtime } from './types.mts';

// `linked`: a linked worktree, whose exclude file is the main checkout's (shared).
interface Where { file: string; start: string; linked: boolean }
type Located = { where: Where } | { skip: true } | { fail: string };
// A git call's answer: its output, or why it failed. `answered`: git ran and said no (an exit status, or no git at all); false for a
// timeout, a kill or a throw. `status` and `stderr` are set only on a failure; `stderr` is read only when the caller asks for it.
export type GitAnswer = { ok: true; out: string } | { ok: false; why: string; answered: boolean; status: number | null; stderr: string };
interface GitOptions { timeout?: number; stderr?: boolean; env?: NodeJS.ProcessEnv }

const reasonOf = (err: unknown): string => (err instanceof Error && 'code' in err && typeof err.code === 'string' && err.code) || (err instanceof Error ? err.message : String(err));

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
const startOf = (prefix: string): string => `/${prefix.replace(GLOB_CHARACTERS, '\\$&')}.cursor/rules/`;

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

// One line of the file: its text and the line ending it had ('' for a last line with none).
interface Line { text: string; end: string }
// What the file holds: its lines, the mode it has (undefined when absent) and the line ending the stack's own lines take.
// `mode` and `links`: undefined where the file is absent.
interface Held { lines: Line[]; mode: number | undefined; links: number | undefined; eol: string }

const lineEnd = /(\r?\n)$/;
function splitLines(text: string): Line[]
{
    return (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((raw) => ({ text: raw.replace(lineEnd, ''), end: lineEnd.exec(raw)?.[1] ?? '' }));
}

// The file, never followed through a link and never decoded lossily. Absent is empty; anything else that cannot be
// held byte for byte (a link, a folder, an unreadable file, bytes that are not UTF-8) gives its reason.
function readExclude(file: string): Held | { fail: string }
{
    let mode: number | undefined;
    let links: number | undefined;
    try
    {
        const stats = fs.lstatSync(file);
        if (!stats.isFile()) return { fail: `the exclude file is ${stats.isSymbolicLink() ? 'a link' : 'not a regular file'}, so it is left as it is` };
        mode = stats.mode & 0o7777;
        links = stats.nlink;
    }
    catch (err)
    {
        if (err instanceof Error && 'code' in err && err.code === ABSENT_CODE) return { lines: [], mode: undefined, links: undefined, eol: '\n' };
        return { fail: `the exclude file could not be read: ${reasonOf(err)}` };
    }
    try
    {
        const bytes = fs.readFileSync(file);
        const text = bytes.toString('utf8');
        if (!Buffer.from(text, 'utf8').equals(bytes)) return { fail: 'the exclude file is not UTF-8, so it is left as it is' };
        const lines = splitLines(text);
        const crlf = lines.filter((line) => line.end === '\r\n').length;
        return { lines, mode, links, eol: crlf > lines.filter((line) => line.end === '\n').length ? '\r\n' : '\n' };
    }
    catch (err) { return { fail: `the exclude file could not be read: ${reasonOf(err)}` }; }
}

// The pairs of this project: the index of the comment line and the rule name. The pattern line is the next one.
function ownPairs(lines: readonly Line[], start: string): { at: number; name: string }[]
{
    const pairs: { at: number; name: string }[] = [];
    for (let at = 0; at + 1 < lines.length; at++)
    {
        const line = (lines[at + 1] as Line).text;
        if ((lines[at] as Line).text !== EXCLUDE_COMMENT || !line.startsWith(start) || !line.endsWith('.mdc')) continue;
        const name = line.slice(start.length, -'.mdc'.length);
        if (isPlainName(name)) pairs.push({ at, name });
    }
    return pairs;
}

// A temp file beside the target, then a rename over it: a failed write keeps the old file. The temp file goes on any failure.
function writeAtomically(file: string, text: string, mode: number | undefined): void
{
    const temp = path.join(path.dirname(file), `.${path.basename(file)}${TEMP_SUFFIX}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try
    {
        if (fs.lstatSync(temp, { throwIfNoEntry: false })?.isFile()) fs.unlinkSync(temp);
        fs.writeFileSync(temp, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
        // The write takes the umask; the user's own mode (0664, say) is put back before the rename.
        if (mode !== undefined) fs.chmodSync(temp, mode);
        fs.renameSync(temp, file);
    }
    catch (err)
    {
        try { if (fs.lstatSync(temp, { throwIfNoEntry: false })?.isFile()) fs.unlinkSync(temp); } catch { /* the first failure is the one reported */ }
        throw err;
    }
}

// Why a write must not happen: a rename would reach a file the user guarded or share a name's bytes with another name.
// null: the write may go on.
function writeBlocked(file: string, held: Held): string | null
{
    try
    {
        const folder = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false });
        if (folder !== undefined && !folder.isDirectory()) return `the folder of the exclude file is ${folder.isSymbolicLink() ? 'a link' : 'not a folder'}, so it is left as it is`;
    }
    catch (err) { return `the folder of the exclude file could not be read: ${reasonOf(err)}`; }
    if (held.mode !== undefined && (held.mode & 0o222) === 0) return 'the exclude file is read-only, so it is left as it is';
    if (held.links !== undefined && held.links > 1) return 'the exclude file is a hard link, so it is left as it is';
    return null;
}

// The names of this project's own pairs and the start of their lines; null where there is no repository or the file could not be read.
function ownNames(o: { projectRoot: string; rt: Runtime }): { names: string[]; start: string } | null
{
    const found = locate(o.projectRoot, o.rt);
    if (!('where' in found)) return null;
    const read = readExclude(found.where.file);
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
    return own === null ? null : own.names.map((name) => ({ name, line: `${own.start}${name}.mdc` }));
}

// Brings this project's own pairs to `want`: a pair whose name left goes, a name with no pair gets one.
// `nameLeft`: in a linked worktree, the pairs this run leaves are named once (the uninstall asks for it).
export function syncExcludes(o: { projectRoot: string; rt: Runtime; want: string[]; log: (line: string) => void; nameLeft?: boolean }): void
{
    const found = locate(o.projectRoot, o.rt);
    if ('skip' in found) return;
    if ('fail' in found) { o.log(LOG.excludeFailed(found.fail)); return; }
    const { file, start, linked } = found.where;
    const read = readExclude(file);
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
    if (left.length) o.log(LOG.excludeShared(left.map((pair) => `${start}${pair.name}.mdc`)));
    const have = new Set(own.map((pair) => pair.name));
    const added = [...want].filter((name) => !have.has(name));
    if (!gone.size && !added.length) return;
    const blocked = writeBlocked(file, read);
    if (blocked !== null) { o.log(LOG.excludeFailed(blocked)); return; }
    const kept = read.lines.filter((_line, at) => !gone.has(at));
    const last = kept[kept.length - 1];
    if (added.length && last !== undefined && last.end === '') kept[kept.length - 1] = { text: last.text, end: read.eol };
    for (const name of added) kept.push({ text: EXCLUDE_COMMENT, end: read.eol }, { text: `${start}${name}.mdc`, end: read.eol });
    const text = kept.map((line) => line.text + line.end).join('');
    try
    {
        writeAtomically(file, text, read.mode);
    }
    catch (err) { o.log(LOG.excludeFailed(reasonOf(err))); }
}
