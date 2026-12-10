// preferences-docs.mts - where the preference docs sit and which ones exist: the docs root, the doc folders, a linked worktree and the docs' text.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { PresentDoc, ReadDir } from './preferences-types.mts';
import type { Layout } from './preferences-types.mts';
import { DOCS, PREFS_DIR } from './preferences-constants.mts';

const require = createRequire(import.meta.url);

export const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// ---------------------------------------------------------------- the docs root

// This script ships inside a skill with no hook-prelude.mts beside it, so it reads the settings itself: the environment,
// then settings.local.json over settings.json (R99). The docs root is <data root>/docs (2.8.0, the user's ruling of
// 2026-10-20); a leftover ALFRED_CODE_DOCS_PATH, which an update moves and removes, is still read first, for an install not updated since.
function setting(projectRoot: string, key: string): string | undefined
{
    if (process.env[key]) return process.env[key];
    for (const file of ['settings.local.json', 'settings.json'])
    {
        try
        {
            const env = (JSON.parse(readText(path.join(projectRoot, '.claude', file)) || '{}') || {}).env || {};
            if (env[key]) return env[key];
        }
        catch { /* a malformed settings file is the next one's case, not a failure */ }
    }
    return undefined;
}
// The data root is always `.alfred` under the project root, as the hooks' layout.mts has it.
export const dataRoot = (_projectRoot?: string): string => '.alfred';
export const docsRoot = (projectRoot: string): string => setting(projectRoot, 'ALFRED_CODE_DOCS_PATH') || `${dataRoot(projectRoot)}/docs`;

export const prefsDir = (projectRoot: string): string => path.resolve(projectRoot, docsRoot(projectRoot), PREFS_DIR);

// A doc that is a link is never read - the hooks paste what they read, and a cloned repo could point one at a credential
// store (audit 2026-10-21 PF-1); lint names it.
export const isLink = (file: string): boolean => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };

// The main checkout of a linked worktree, read from git's own files as the hooks read it (hook-prelude.mts checkoutsOf),
// or null: the `.git` file's `gitdir:`, then that dir's `commondir`.
function mainCheckout(projectRoot: string): string | null
{
    const text = readText(path.join(projectRoot, '.git'));
    const line = text && /^gitdir:\s*(.+?)\s*$/m.exec(text);
    if (!line) return null;
    const gitdir = path.resolve(projectRoot, line[1] as string);
    const commondir = readText(path.join(gitdir, 'commondir'));
    const common = commondir ? path.resolve(gitdir, commondir.trim())
        : path.basename(path.dirname(gitdir)) === 'worktrees' ? path.dirname(path.dirname(gitdir)) : null;
    return common && path.basename(common) === '.git' ? path.dirname(common) : null;
}

// Where each doc is looked for, in order: this checkout, then a linked worktree's main checkout - the personal docs are
// git-ignored (audit 2026-10-21 Q-1), so a seat's worktree has none of its own.
export const prefsDirs = (projectRoot: string): string[] =>
{
    const main = mainCheckout(projectRoot);
    return [...new Set([prefsDir(projectRoot), ...(main ? [path.resolve(main, docsRoot(projectRoot), PREFS_DIR)] : [])])];
};

// The dirs a READER walks (R3): this project's own (prefsDirs, nothing skipped), then each linked workspace member's,
// nearest first. A copy with no layout.mts beside the hooks, or an older one, reads the own alone; no capture writes, lints
// or numbers through this list.
export function readDirs(projectRoot: string, { env = process.env }: { env?: NodeJS.ProcessEnv } = {}): ReadDir[]
{
    const own = prefsDirs(projectRoot).map((dir) => ({ dir, skip: new Set<string>() }));
    let up: ReadDir[] = [];
    try
    {
        const layout: Layout = require([path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(projectRoot, '.claude', 'hooks')].map((d) => path.join(d, 'layout.mts')).find((f) => fs.existsSync(f)) as string);
        if (typeof layout.ancestorPrefsDirs === 'function') up = layout.ancestorPrefsDirs(projectRoot, { env }) as ReadDir[];
    }
    catch { /* no layout beside the skill: the own dirs alone */ }
    return [...own, ...up];
}

// The entry docs that exist and hold text, in code, architecture, git, personal order. Each is read where it first sits;
// a link there is left out, never passed over for another copy.
export function presentDocs(projectRoot: string, area: string | null = null): PresentDoc[]
{
    const dirs = prefsDirs(projectRoot);
    const exists = (file: string): boolean => { try { fs.lstatSync(file); return true; } catch { return false; } };
    return DOCS.filter((d) => !area || d.area === area)
        .map((d) => ({ ...d, abs: dirs.map((dir) => path.join(dir, d.file)).find(exists) || path.join(dirs[0] as string, d.file) }))
        .filter((d) => !isLink(d.abs)).map((d) => ({ ...d, text: readText(d.abs) }))
        .filter((d): d is PresentDoc => d.text !== null && d.text.trim() !== '');
}

// A path as the report names it: project-relative where it can be, so a line is pasteable.
export const shown = (projectRoot: string, abs: string): string =>
{
    const rel = path.relative(projectRoot, abs);
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs).split(path.sep).join('/');
};

// The code and architecture docs in `dir` - the update's reads, which name the docs root it migrated (a linked doc is
// never read).
export function codeDocsIn(dir: string): PresentDoc[]
{
    return DOCS.filter((d) => d.area === 'code' || d.area === 'architecture').map((d) =>
    {
        const abs = path.join(dir, d.file);
        return isLink(abs) ? null : { ...d, abs, text: readText(abs) };
    }).filter((d): d is PresentDoc => d !== null && d.text !== null);
}
