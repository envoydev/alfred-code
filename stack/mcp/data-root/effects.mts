// effects.mts - what the project data root reads and writes on disk: where it is, its .gitignore, a text write, a move, git's answer.
// A part of ../data-root.mts, which re-exports what a caller reads. What the folder is for: see its head.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson } from '../../../scripts/install/json-file.mts';
import { removePath } from '../../../scripts/install/remove-path.mts';
import { variablesOf } from '../../hooks/layout.mts';
import { DATA_IGNORE_HEAD, DATA_ROOT_DEFAULT, GIT_TIMEOUT_MS, ROOT_ENTRIES, SECRET_FILES } from './constants.mts';
import { checkDataPath, dataIgnoreText, envOf, readRootLine, relOf, targetOf } from './logic.mts';
import type { DataRootInfo, MoveResult } from './types.mts';

/** The error a failed fs call throws: it carries a `code`. */
export const errnoOf = (err: unknown): NodeJS.ErrnoException => (err as NodeJS.ErrnoException);
/** The reason a failed fs call gives: its code, else its message. */
export const whyOf = (err: unknown): string => errnoOf(err).code || errnoOf(err).message;

// ------------------------------------------------------------------ the setting

// One ALFRED_CODE_<suffix> setting as a script outside a session sees it: the shell env, then this machine's file before
// the shared one, the way Claude Code layers them - the files are read here, since no session hands their env over. '' when none of them names it.
export function settingFrom({ env, projectDir, suffix }: { env: NodeJS.ProcessEnv, projectDir?: string | undefined, suffix: string }): string
{
    const read = (e: NodeJS.ProcessEnv) => envOf(e, suffix);
    const own = String(read(env) || '').trim();
    if (own || !projectDir) return own;
    const account = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    for (const file of [
        path.join(projectDir, '.claude', 'settings.local.json'),
        path.join(projectDir, '.claude', 'settings.json'),
        path.join(account, 'settings.json'),
    ])
    {
        try
        {
            const value = String(read((JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {}).env || {}) || '').trim();
            if (value) return value;
        }
        catch { /* absent, unreadable or malformed: the next file answers */ }
    }
    return '';
}

// ------------------------------------------------------------------ where the root is

// THE FIXED ROOT (2026-11-11): the data root is always `.alfred`. What follows finds a folder an EARLIER release left
// elsewhere, so the installer can move it (scripts/install/fixed-root.mts) - until the support floor takes both out.
// The names in `dir` the stack owns: ROOT_ENTRIES, plus a `.gitignore` carrying the stack's header. [] for no folder.
export function stackEntries(dir: string): string[]
{
    let names;
    try { names = fs.readdirSync(dir); } catch { return []; }
    return names.filter((n) =>
    {
        if (n !== '.gitignore') return ROOT_ENTRIES.includes(n);
        try { return fs.readFileSync(path.join(dir, n), 'utf8').includes(DATA_IGNORE_HEAD); } catch { return false; }
    });
}
// Two root names are one folder when both exist and resolve to the same place, else when they spell the same - without
// case where the disk has none (the rule layout.mts uses for its chain keys).
export function sameRoot(projectDir: string, a: string, b: string): boolean
{
    const abs = (r: string) => path.join(projectDir, ...r.split('/'));
    try { return fs.realpathSync.native(abs(a)) === fs.realpathSync.native(abs(b)); } catch { /* one of them is absent */ }
    const fold = (v: string) => (process.platform === 'win32' || process.platform === 'darwin' ? v.toLowerCase() : v);
    return fold(a) === fold(b);
}
// { root, sources, refused, candidates } for a project. `candidates` is every usable name, in order - the key in
// settings.local.json, the key in settings.json, the stamp's line - as { root, from }; a name checkDataPath refuses goes
// to `refused` ({ raw, file, why }). `sources` is each distinct candidate that is not `.alfred` and whose folder holds
// an entry the stack owns (its ignore file counts only alone); `root` is the first of them, else `.alfred`. No shell env, no account file, nothing written.
export function dataRootOf({ projectDir, stampFile }: { projectDir?: string | undefined, stampFile?: string | undefined, env?: unknown } = {}): DataRootInfo
{
    const out: DataRootInfo = { root: DATA_ROOT_DEFAULT, sources: [], refused: [], candidates: [] };
    if (!projectDir) return out;
    const named = [];
    for (const file of ['settings.local.json', 'settings.json'])
    {
        const raw = String(envOf((readJson(path.join(projectDir, '.claude', file)) || {}).env || {}, 'DATA_PATH') || '').trim();
        if (raw) named.push({ raw, file });
    }
    let stampText = '';
    try { stampText = fs.readFileSync(stampFile || path.join(projectDir, '.claude', 'alfred-code.stamp'), 'utf8'); } catch { /* no stamp */ }
    const line = readRootLine(stampText);
    if (line) named.push({ raw: line, file: 'stamp' });
    for (const { raw, file } of named)
    {
        const checked = checkDataPath(raw);
        if (!checked.ok) { out.refused.push({ raw, file, why: checked.why }); continue; }
        out.candidates.push({ root: checked.value, from: file });
        if ([DATA_ROOT_DEFAULT, ...out.sources].some((r) => sameRoot(projectDir, r, checked.value))) continue;
        // The stack's ignore file beside only the project's own entries is what the one-time move leaves: no source.
        const dir = path.join(projectDir, ...checked.value.split('/'));
        const owned = stackEntries(dir);
        if (owned.some((e) => e !== '.gitignore') || (owned.length && fs.readdirSync(dir).length === 1)) out.sources.push(checked.value);
    }
    out.root = out.sources[0] || DATA_ROOT_DEFAULT;
    return out;
}
// The store under a root, `.secrets` before `.sensitive-data`: { rel, name }, or null when neither is a regular file - a
// folder or a link under the name is no store.
export function findSecretsFile(projectDir: string, root: string = DATA_ROOT_DEFAULT): { rel: string, name: string } | null
{
    for (const name of SECRET_FILES)
    {
        // targetOf answers null only for a class other than 'sensitive'.
        const rel = targetOf('sensitive', relOf(root), name) as string;
        if (isFile(path.join(projectDir, ...rel.split('/')))) return { rel, name };
    }
    return null;
}

// ------------------------------------------------------------------ the root's own .gitignore

// Before the sensitive-data file lands in a root: the file is written only when absent (the installer keeps it current),
// with the docs root and versioning the settings name - else `<root>/docs`, what every install writes, and the committed
// shape.
// 'written' | 'present'.
export function ensureRootIgnore({ projectDir, root, env = process.env }: { projectDir: string, root: string, env?: NodeJS.ProcessEnv }): 'written' | 'present'
{
    const base = path.join(projectDir, ...String(root).split('/'));
    const file = path.join(base, '.gitignore');
    if (fs.existsSync(file)) return 'present';
    const docsPath = settingFrom({ env, projectDir, suffix: 'DOCS_PATH' }) || `${root}/docs`;
    // The docs mode is one of the stack's variables (D4): the hooks' loader reads it, the project's variables.json first (the old variables file is the fallback).
    let mode = '';
    try { mode = String(variablesOf(projectDir, { env }).values.ALFRED_CODE_DOCS_VERSIONING || '').trim().toLowerCase(); }
    catch { /* a variables read that throws: the committed shape */ }
    fs.mkdirSync(base, { recursive: true });
    // `wx`: another run at the same moment may have written it - its file stands.
    try { fs.writeFileSync(file, dataIgnoreText({ root, docsPath, mode }), { flag: 'wx' }); }
    catch (err) { if (errnoOf(err).code === 'EEXIST') return 'present'; throw err; }
    return 'written';
}

// A text write that survives a Windows Hidden or System attribute. Node opens a file for 'w' with
// CREATE_ALWAYS, which Windows refuses (EPERM) on a hidden file unless the open asks for the attribute
// too - measured on a file carrying 'H', whose write failed. An existing file is then opened in place, truncated and
// rewritten, which keeps its attributes. Any other error is the caller's.
export function writeText(file: string, text: string): void
{
    try { fs.writeFileSync(file, text); return; }
    catch (err)
    {
        if (!((['EPERM', 'EACCES'] as (string | undefined)[])).includes(errnoOf(err).code) || !fs.existsSync(file)) throw err;
    }
    const fd = fs.openSync(file, 'r+');
    try
    {
        fs.ftruncateSync(fd, 0);
        fs.writeSync(fd, text, 0, 'utf8');
    }
    finally { fs.closeSync(fd); }
}

// ------------------------------------------------------------------ moving

const isDir = (p: string): boolean => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
export const isFile = (p: string): boolean => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
// A folder holding nothing but a `.gitignore` holds no data: the installer's ignore files land before a
// launcher moves the data in, and must never read as the data already being there.
const isEmptyDir = (p: string): boolean => { try { return fs.readdirSync(p).every((n) => n === '.gitignore'); } catch { return false; } };

// One folder, one rename: 'moved', 'absent' (nothing there, or a link or file that is not ours to move),
// 'conflict' (the target already holds data - neither side is touched) or 'failed' (the rename refused:
// EBUSY / EPERM on Windows for a folder a process holds, EXDEV across filesystems).
// `file`: the entry is one file (the .sensitive-data store) - any file already at the target is a conflict.
export function moveEntry(from: string, to: string, { file = false }: { file?: boolean } = {}): MoveResult
{
    if (file ? !isFile(from) : !isDir(from)) return { state: 'absent' };
    if (fs.existsSync(to))
    {
        if (file || !isEmptyDir(to)) return { state: 'conflict' };
        try { removePath(to); } catch (err) { return { state: 'failed', why: whyOf(err) }; }
    }
    try
    {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(from, to);
        return { state: 'moved' };
    }
    catch (err) { return { state: 'failed', why: whyOf(err) }; }
}
// git's answer for a path: true ignored, false not ignored (or tracked), null no repository / no git.
export function gitIgnores(projectDir: string, rel: string): boolean | null
{
    const r = spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: projectDir, stdio: 'ignore', timeout: GIT_TIMEOUT_MS });
    return r.status === 0 ? true : r.status === 1 ? false : null;
}
