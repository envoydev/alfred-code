// quality-state-effects.mts - what quality-state-command.mts reads from outside: the project's settings, its quality docs and git.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Git, StampReads } from './quality-state-types.mts';
import { GIT_TIMEOUT_MS, QUALITY_DIR, SETTINGS_FILES } from './quality-state-constants.mts';
import { insideOf } from './quality-state-lines.mts';

const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const settingsEnv = (file: string): Record<string, string | undefined> => { try { return (JSON.parse(readText(file) || 'null') || {}).env || {}; } catch { return {}; } };

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
const envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };

// The docs root: a leftover ALFRED_CODE_DOCS_PATH first (the 2.x line), settings.local.json over settings.json, else
// <data root>/docs.
function docsRoot(projectRoot: string): string
{
    if (process.env.ALFRED_CODE_DOCS_PATH) return process.env.ALFRED_CODE_DOCS_PATH;
    for (const file of SETTINGS_FILES)
    {
        const value = settingsEnv(path.join(projectRoot, '.claude', file)).ALFRED_CODE_DOCS_PATH;
        if (value) return value;
    }
    return `${dataRoot()}/docs`;
}

// The folder the call reads: the one --root names, else the current one. One that is no folder throws, naming it.
export function rootOf(named: string | null | undefined): string
{
    const root = named === undefined ? process.cwd() : path.resolve(named ?? '');
    if (named !== undefined && (!named || !fs.existsSync(root))) throw new Error(`no folder at ${named ?? '--root'}`);
    if (!fs.statSync(root).isDirectory()) throw new Error(`${root} is not a folder`);
    return root;
}

// A quality doc's text: null where there is none, '' where it cannot be read.
export function qualityDoc(root: string, file: string): string | null
{
    const doc = path.join(path.resolve(root, docsRoot(root)), QUALITY_DIR, file);
    return fs.existsSync(doc) ? readText(doc) ?? '' : null;
}

function gitOf(root: string): Git
{
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
    return (args) =>
    {
        const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, env, encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
        return { status: r.error ? -1 : r.status, out: String(r.stdout || '').trim() };
    };
}

// `without` holds the joined projects a root's own code leaves out: their commits and changes say nothing about the root's docs.
export function stampReads(root: string, without: string[]): StampReads
{
    const git = gitOf(root);
    // Out of the pathspec: the docs root and the data root, each only where it sits inside the project.
    const own = [docsRoot(root), dataRoot()].map((dir) => insideOf(root, path.resolve(root, dir))).filter((rel) => rel !== null);
    const spec = ['--', '.', ...own.map((rel) => `:(exclude)${rel}`), ...without.map((dir) => `:(exclude,literal)${dir}`)];
    const head = git(['rev-parse', '--verify', '-q', 'HEAD']);
    let treeDirty: boolean | null | undefined;
    return {
        hasGit: head.status === 0 && Boolean(head.out),
        isApartInside: without.every((dir) => insideOf(root, path.resolve(root, dir))),
        isAncestor: (sha) => git(['merge-base', '--is-ancestor', sha, 'HEAD']).status === 0,
        commitsSince: (sha) => { const count = git(['rev-list', '--count', `${sha}..HEAD`, ...spec]); return count.status === 0 ? Number(count.out) || 0 : null; },
        isTreeDirty: () =>
        {
            if (treeDirty !== undefined) return treeDirty;
            const changes = git(['status', '--porcelain', ...spec]);
            treeDirty = changes.status === 0 ? Boolean(changes.out) : null;
            return treeDirty;
        },
    };
}
