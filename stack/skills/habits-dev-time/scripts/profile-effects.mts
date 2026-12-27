// profile-effects.mts - what profile.js touches outside: the hook engine, git, the settings files and the streams.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { GIT_MS, IGNORED_CALL, TRACKED_CALL } from './profile-constants.mts';
import { isPlainObject, parseJson, renderLike } from './profile-json.mts';
import type { Env, Loader, Place, Read, Report, Settings } from './profile-types.mts';

// The stream handle blockingStdio reads, which Node has and its typings leave out.
declare global
{
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

const require = createRequire(import.meta.url);

// A hook engine beside the skills folder (the plugin, a real copy in .claude), else in a project's .claude/hooks: hookEngine of
// capture-preferences/scripts/tools-base.mts. The last root is the project a store copy serves: <project>/.alfred/stack/skills/<name>/scripts.
function hookEngine(roots: string[]): Loader | null
{
    const store = path.join(import.meta.dirname, '..', '..', '..', '..', '..');
    const folders = [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), ...[...roots, store].map((root) => path.join(root, '.claude', 'hooks'))];
    const file = folders.map((folder) => path.join(folder, 'layout.mts')).find((at) => fs.existsSync(at));
    return file === undefined ? null : require(file) as Loader;
}

// With no engine: the nearest folder at or above `start` that holds a .claude or a .git, never the home folder.
function nearestProject(start: string): string
{
    const home = path.resolve(os.homedir());
    for (let at = start; at !== home; at = path.dirname(at))
    {
        if (['.claude', '.git'].some((name) => fs.existsSync(path.join(at, name)))) return at;
        if (path.dirname(at) === at) break;
    }
    return start;
}

export function placeOf(root: string, env: Env = process.env): Place
{
    const start = path.resolve(root);
    const near = nearestProject(start);
    let loader: Loader | null = null;
    try { loader = hookEngine([near, ...(env.CLAUDE_PROJECT_DIR ? [env.CLAUDE_PROJECT_DIR] : [])]); }
    catch { /* an engine that does not load is no engine */ }
    if (loader === null) return { checkout: near, base: near, env, loader };
    const { checkout } = loader.projectRootOf(start);
    const main = loader.mainCounterpart(checkout);
    return { checkout, base: main !== null && fs.existsSync(main) ? main : checkout, env, loader };
}

export function readSettings(file: string): Read
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { ok: true, text: null, data: {} } : { ok: false, why: 'the file cannot be read' }; }
    if (text.trim() === '') return { ok: true, text, data: {} };
    let data: unknown;
    try { data = parseJson(text); } catch { return { ok: false, why: 'the file is not valid JSON' }; }
    if (!isPlainObject(data)) return { ok: false, why: 'the file holds no JSON object' };
    if (Object.hasOwn(data, 'env') && !isPlainObject(data.env)) return { ok: false, why: 'its env is no object' };
    return { ok: true, text, data: data as Settings };
}

function inRepository(folder: string): boolean
{
    for (let at = folder; ; at = path.dirname(at))
    {
        if (fs.existsSync(path.join(at, '.git'))) return true;
        if (path.dirname(at) === at) return false;
    }
}

// git's exit status for a settings file, asked from its project folder; null where there is no repository or git does not answer.
function gitStatus(file: string, args: readonly string[]): number | null
{
    const project = path.dirname(path.dirname(file));
    if (!inRepository(project)) return null;
    // No inherited GIT_*: a caller inside a git hook would name another repository.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
    return spawnSync('git', [...args], { cwd: project, env: { ...env, GIT_OPTIONAL_LOCKS: '0' }, stdio: 'ignore', timeout: GIT_MS, windowsHide: true }).status;
}

export const isTracked = (file: string): boolean => gitStatus(file, TRACKED_CALL) === 0;
/** True only where git answers that it does not ignore the file: no repository and a git that fails say nothing. */
export const isUnignored = (file: string): boolean => gitStatus(file, IGNORED_CALL) === 1;

/**
 * Why the file takes no write, or null: a link, a read-only file, one that does not read, and - unless a value is being taken out - a file
 * git tracks or cannot answer for.
 */
export function writeProblem(file: string, removing = false): string | null
{
    const claude = path.dirname(file);
    try
    {
        if (fs.lstatSync(claude, { throwIfNoEntry: false })?.isSymbolicLink()) return 'its folder is a link';
        if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return 'the file is a link';
    }
    catch { return 'the file cannot be read'; }
    if (fs.existsSync(path.join(claude, '.git'))) return 'its folder is a repository of its own';
    const read = readSettings(file);
    if (!read.ok) return read.why;
    // The rename would replace a read-only file all the same.
    try { if (read.text !== null) fs.accessSync(file, fs.constants.W_OK); }
    catch { return 'the file is read-only'; }
    if (removing || !inRepository(path.dirname(claude))) return null;
    const status = gitStatus(file, TRACKED_CALL);
    if (status === 1) return null;
    return status === 0 ? 'git tracks the file' : 'git cannot say the file is untracked';
}

const textNow = (file: string): string | null =>
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
};

/**
 * Writes `data` through a temporary file in the shape `text` was read in, keeping the file's permission bits. An equal text writes nothing,
 * and a file that no longer holds `text` right before the rename is left alone (`stale`).
 * A limit, taken without a lock: two saves in the same instant can both pass that check, and one key is then lost.
 */
export function writeSettings(file: string, data: Settings, text: string | null): { why: string; stale?: true } | { changed: boolean }
{
    const next = renderLike(data, text);
    if (next === text) return { changed: false };
    const temporary = `${file}.${process.pid}.tmp`;
    try
    {
        const mode = fs.statSync(file, { throwIfNoEntry: false })?.mode;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(temporary, next);
        if (mode !== undefined) fs.chmodSync(temporary, mode & 0o7777);
        if (textNow(file) !== text)
        {
            fs.unlinkSync(temporary);
            return { why: 'the file changed while it was being written', stale: true };
        }
        fs.renameSync(temporary, file);
        return { changed: true };
    }
    catch
    {
        try { fs.unlinkSync(temporary); } catch { /* none made */ }
        return { why: 'the file cannot be written' };
    }
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

export function readInput(from: string, onEnd: (text: string | null) => void): void
{
    if (from !== '-')
    {
        let text: string | null = null;
        try { text = fs.readFileSync(from, 'utf8'); } catch { /* said by the caller */ }
        onEnd(text);
        return;
    }
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => { text += chunk; });
    process.stdin.on('end', () => { onEnd(text); });
}

export function finish({ lines, exitCode }: Report): never
{
    blockingStdio();
    for (const line of lines) (exitCode === 0 ? console.log : console.error)(line);
    process.exit(exitCode);
}
