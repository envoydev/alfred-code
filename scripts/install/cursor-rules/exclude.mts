// A local install's `.git/info/exclude` lines: one pair per `.mdc` file the stack wrote - a comment, then the line - so git status
// stays clean. Only an exact pair is the stack's. Every failure names itself and changes nothing; nothing here throws.
import fs from 'node:fs';
import path from 'node:path';
import { ABSENT_CODE, CONTROL_CHARACTER, EXCLUDE_COMMENT, GIT_ARGS, GIT_TIMEOUT_MS, GLOB_CHARACTERS, LOG } from './constants.mts';
import { isPlainName } from './plan.mts';
import type { Runtime } from './types.mts';

interface Where { file: string; start: string }
type Located = { where: Where } | { skip: true } | { fail: string };
type GitAnswer = { ok: true; out: string } | { ok: false; why: string; answered: boolean };

const reasonOf = (err: unknown): string => (err instanceof Error && 'code' in err && typeof err.code === 'string' && err.code) || (err instanceof Error ? err.message : String(err));

function ask(rt: Runtime, cwd: string, args: readonly string[], timeout?: number): GitAnswer
{
    const label = `git ${args.join(' ')}`;
    try
    {
        const run = rt.spawnCommand('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], ...(timeout === undefined ? {} : { timeout }) });
        if (run.status === 0) return { ok: true, out: String(run.stdout) };
        const missing = run.status === null && run.error !== undefined && 'code' in run.error && run.error.code === ABSENT_CODE;
        return { ok: false, why: run.status === null ? `${label} did not answer` : `${label} exited with status ${run.status}`, answered: run.status !== null || missing };
    }
    catch (err) { return { ok: false, why: `${label} failed: ${reasonOf(err)}`, answered: false }; }
}

// The project's folder gets a backslash before a character a pattern reads as a glob.
const startOf = (prefix: string): string => `/${prefix.replace(GLOB_CHARACTERS, '\\$&')}.cursor/rules/`;

// The exclude file and the line start of this project, built from its real root. Not a repository: skip.
function locate(projectRoot: string, rt: Runtime): Located
{
    let root: string;
    try { root = fs.realpathSync.native(projectRoot); }
    catch (err) { return { fail: `the project folder could not be resolved: ${reasonOf(err)}` }; }
    const inside = ask(rt, root, GIT_ARGS.inside);
    if (!inside.ok) return inside.answered ? { skip: true } : { fail: inside.why };
    if (inside.out.trim() !== 'true') return { skip: true };
    const exclude = ask(rt, root, GIT_ARGS.exclude, GIT_TIMEOUT_MS);
    if (!exclude.ok) return { fail: exclude.why };
    const prefix = ask(rt, root, GIT_ARGS.prefix, GIT_TIMEOUT_MS);
    if (!prefix.ok) return { fail: prefix.why };
    const given = exclude.out.replace(/\r?\n$/, '');
    const folder = prefix.out.replace(/\r?\n$/, '');
    if (!given) return { fail: 'git gave no exclude path' };
    if (CONTROL_CHARACTER.test(folder)) return { fail: 'the project\'s path from the repository top holds a control character' };
    return { where: { file: path.resolve(root, given), start: startOf(folder) } };
}

// The file's text, '' where it is absent; a file that is there and cannot be read gives its reason.
function readExclude(file: string): { text: string } | { fail: string }
{
    try { return { text: fs.readFileSync(file, 'utf8') }; }
    catch (err) { return err instanceof Error && 'code' in err && err.code === ABSENT_CODE ? { text: '' } : { fail: `the exclude file could not be read: ${reasonOf(err)}` }; }
}

// The pairs of this project: the index of the comment line and the rule name. The pattern line is the next one.
function ownPairs(lines: readonly string[], start: string): { at: number; name: string }[]
{
    const pairs: { at: number; name: string }[] = [];
    for (let at = 0; at + 1 < lines.length; at++)
    {
        const line = lines[at + 1] as string;
        if (lines[at] !== EXCLUDE_COMMENT || !line.startsWith(start) || !line.endsWith('.mdc')) continue;
        const name = line.slice(start.length, -'.mdc'.length);
        if (isPlainName(name)) pairs.push({ at, name });
    }
    return pairs;
}

// The names of this project's own pairs; null where there is no repository or the file could not be read.
export function ownExcludes(o: { projectRoot: string; rt: Runtime }): string[] | null
{
    const found = locate(o.projectRoot, o.rt);
    if (!('where' in found)) return null;
    const read = readExclude(found.where.file);
    if ('fail' in read) return null;
    return ownPairs(read.text.split(/\r?\n/), found.where.start).map((pair) => pair.name);
}

// Brings this project's own pairs to `want`: a pair whose name left goes, a name with no pair gets one.
export function syncExcludes(o: { projectRoot: string; rt: Runtime; want: string[]; log: (line: string) => void }): void
{
    const found = locate(o.projectRoot, o.rt);
    if ('skip' in found) return;
    if ('fail' in found) { o.log(LOG.excludeFailed(found.fail)); return; }
    const { file, start } = found.where;
    const read = readExclude(file);
    if ('fail' in read) { o.log(LOG.excludeFailed(read.fail)); return; }
    const want = new Set<string>();
    for (const name of o.want)
    {
        if (isPlainName(name)) want.add(name);
        else o.log(LOG.badName(name));
    }
    const eol = read.text.includes('\r\n') ? '\r\n' : '\n';
    const lines = read.text.split(/\r?\n/);
    const own = ownPairs(lines, start);
    const gone = new Set(own.filter((pair) => !want.has(pair.name)).flatMap((pair) => [pair.at, pair.at + 1]));
    const kept = lines.filter((_line, at) => !gone.has(at));
    const have = new Set(own.map((pair) => pair.name));
    const added = [...want].filter((name) => !have.has(name));
    if (!gone.size && !added.length) return;
    if (kept[kept.length - 1] !== '') kept.push('');
    const body = kept.slice(0, kept.length - 1);
    for (const name of added) body.push(EXCLUDE_COMMENT, `${start}${name}.mdc`);
    const text = body.length ? `${body.join(eol)}${eol}` : '';
    try
    {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    }
    catch (err) { o.log(LOG.excludeFailed(reasonOf(err))); }
}
