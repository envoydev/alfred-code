#!/usr/bin/env node
// quality-state.js - the three quality docs' state for /capture-quality's chain ask, one line per part in table order:
//
//   architecture-quality: absent | unstamped | current <branch>@<sha> | stale <branch>@<sha> (<why>)
//   code-quality: ...
//   test-coverage-quality: ...
//
// Each doc's first stamp line (`As of:` for the two assessments, `Captured:` for the coverage doc) is held against git
// with the docs root and the data root out of the pathspec, so committing a captured doc, or leaving one uncommitted,
// never makes a part stale. The why is `<n> commits behind HEAD`, `not on this branch`, `uncommitted changes`, `no git`, `git failed`
// or a --without that names no folder inside the project.
// Run from the project root, or name it with --root <dir>, each joined project below it that is not its own with
// --without <path>; it reads the docs and the settings that place them, nothing else, and always exits 0.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./quality-state.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const PARTS: readonly (readonly [string, string, string])[] = [
    ['architecture-quality', 'ARCHITECTURE-ASSESSMENT.md', 'As of'],
    ['code-quality', 'CODE-ASSESSMENT.md', 'As of'],
    ['test-coverage-quality', 'COVERAGE-QUALITY.md', 'Captured'],
];

const readText = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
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
// <data root>/docs - awareness-state.js docsRoot, with the data root read as data-root-reader reads it.
function docsRoot(projectRoot: string, env: NodeJS.ProcessEnv = process.env): string
{
    if (env.ALFRED_CODE_DOCS_PATH) return env.ALFRED_CODE_DOCS_PATH;
    for (const file of ['settings.local.json', 'settings.json'])
    {
        const value = settingsEnv(path.join(projectRoot, '.claude', file)).ALFRED_CODE_DOCS_PATH;
        if (value) return value;
    }
    return `${dataRoot(env)}/docs`;
}

function gitOf(projectRoot: string): (args: string[]) => { status: number | null; out: string }
{
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
    return (args: string[]) =>
    {
        const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: projectRoot, env, encoding: 'utf8', timeout: 10000 });
        return { status: r.error ? -1 : r.status, out: String(r.stdout || '').trim() };
    };
}

// The stamp's branch, sha and +dirty from its first line under the label, markup around it allowed.
function stampOf(text: string, label: string): { branch: string; sha: string; dirty: boolean } | null
{
    const re = new RegExp(`^[ \\t>*_\`]*${label}:[ \\t*_\`]*([^\\s@\`*,]+)@([0-9a-f]{4,64})\\b(\\+dirty)?[^\\n]*`, 'm');
    const m = re.exec(String(text).replace(/\r\n/g, '\n'));
    return m ? { branch: m[1] ?? '', sha: m[2] ?? '', dirty: Boolean(m[3]) || m[0].includes('+dirty') } : null;
}

function main()
{
    const at = process.argv.indexOf('--root');
    const root = at < 0 ? process.cwd() : path.resolve(process.argv[at + 1] ?? '');
    if (at >= 0 && (!process.argv[at + 1] || !fs.existsSync(root))) throw new Error(`no folder at ${process.argv[at + 1] ?? '--root'}`);
    if (!fs.statSync(root).isDirectory()) throw new Error(`${root} is not a folder`);
    // The joined projects a root's own code leaves out: their commits and changes say nothing about the root's docs.
    const without = process.argv.flatMap((arg, i) => (arg === '--without' && process.argv[i + 1] ? [process.argv[i + 1] as string] : []));
    const apart = without.map((p) => `:(exclude,literal)${p}`);
    const docs = path.resolve(root, docsRoot(root));
    // Out of the pathspec: the docs root and the data root, each only where it sits inside the project.
    const inside = (p: string): string | null => { const rel = path.relative(root, p).split(path.sep).join('/'); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null; };
    const spec = ['--', '.', ...[inside(docs), inside(path.resolve(root, dataRoot()))].filter(Boolean).map((rel) => `:(exclude)${rel}`), ...apart];
    const git = gitOf(root);
    const head = git(['rev-parse', '--verify', '-q', 'HEAD']);
    const hasGit = head.status === 0 && Boolean(head.out);
    let dirtyTree: boolean | null | undefined;
    for (const [part, file, label] of PARTS)
    {
        const doc = path.join(docs, 'quality', file);
        if (!fs.existsSync(doc)) { console.log(`${part}: absent`); continue; }
        const stamp = stampOf(readText(doc) ?? '', label);
        if (!stamp) { console.log(`${part}: unstamped`); continue; }
        const at = `${stamp.branch}@${stamp.sha.slice(0, 7)}`;
        if (!hasGit) { console.log(`${part}: stale ${at} (no git)`); continue; }
        if (git(['merge-base', '--is-ancestor', stamp.sha, 'HEAD']).status !== 0) { console.log(`${part}: stale ${at} (not on this branch)`); continue; }
        // What cannot be judged is never current: a path that leaves nothing out of the root, or a git read that failed.
        if (!without.every((p) => inside(path.resolve(root, p)))) { console.log(`${part}: stale ${at} (--without names no folder inside the project)`); continue; }
        const count = git(['rev-list', '--count', `${stamp.sha}..HEAD`, ...spec]);
        const behind = Number(count.out) || 0;
        if (behind) { console.log(`${part}: stale ${at} (${behind} commits behind HEAD)`); continue; }
        const changes = (): boolean | null => { const r = git(['status', '--porcelain', ...spec]); return r.status === 0 ? Boolean(r.out) : null; };
        if (dirtyTree === undefined) dirtyTree = changes();
        if (count.status !== 0 || dirtyTree === null) { console.log(`${part}: stale ${at} (git failed)`); continue; }
        console.log(stamp.dirty || dirtyTree ? `${part}: stale ${at} (uncommitted changes)` : `${part}: current ${at}`);
    }
}

if (IS_MAIN)
{
    try { main(); }
    catch (err) { console.log(`quality-state: failed (${err instanceof Error ? err.message : String(err)})`); }
    process.exitCode = 0;
}
