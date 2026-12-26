// WHAT GIT SAYS OF THE RUN'S FILES - the reader under run-made.mts: every git call of one judged act, under one deadline. A
// guard starts no command a project chooses, so no filter, no textconv and no diff driver runs here.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ATTRIBUTES_FILE, ATTRIBUTES_SPEC, CLOCK_SLACK_MS, DIFF_MAX_BYTES, GIT_TIMEOUT_MS, NO_DRIVER, PATHSPEC_ENV_RE } from './run-made-constants.mts';
import { isLink, realOf } from './run-made-rows.mts';
import type { GitIn, Op, Span } from './run-made-types.mts';

const require = createRequire(import.meta.url);

// git until `until`: past it a call throws, so the act asks.
export const gitUntil = (until: number): GitIn => (cwd) => (argv) =>
{
    const left = until - Date.now();
    if (left <= 0) throw new Error('past the deadline');
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !PATHSPEC_ENV_RE.test(key)));
    return execFileSync(...prelude.gitSafe(argv, { cwd, env, timeout: Math.min(left, GIT_TIMEOUT_MS), killSignal: 'SIGKILL', maxBuffer: DIFF_MAX_BYTES, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).toString();
};

// A path inside a worktree as git names it.
export const treePath = (tree: string, file: string): string => path.relative(tree, file).replace(/\\/g, '/');

// Whether git says the folder is the top of a linked worktree now, the one the call added: its `.git` file is no older and
// no newer than that call.
export function linkedTreeNow(dir: string, span: Span, gitAt: GitIn): boolean
{
    try
    {
        if (isLink(dir)) return false;
        const gitFile = fs.lstatSync(path.join(dir, '.git'));
        if (!gitFile.isFile() || !(gitFile.mtimeMs >= span.from && gitFile.mtimeMs <= span.to + CLOCK_SLACK_MS)) return false;
        const [top = '', gitDir = '', common = ''] = gitAt(dir)(['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir']).split(/\r?\n/);
        const real = realOf(dir);
        return real !== null && top !== '' && common !== '' && realOf(top) === real && realOf(path.resolve(dir, gitDir)) !== realOf(path.resolve(dir, common));
    }
    catch { return false; }
}

// git's own copy of a file of the worktree, else null: as git holds it, or (`--filters`) as git checks it out.
export function committed(tree: string, real: string, gitAt: GitIn, as: 'blob' | '--filters' = 'blob'): string | null
{
    try { return gitAt(tree)([...NO_DRIVER, 'cat-file', as, `HEAD:${treePath(tree, real)}`]); }
    catch { return null; }
}

const withCrlf = (text: string): string => text.replace(/\n/g, '\r\n');

// Whether git names no filter for any of the paths. `cat-file --filters` and a status run a filter's program, and a
// guard starts no command a project chooses.
function unfiltered(tree: string, files: string[], gitAt: GitIn): boolean
{
    const rels = files.map((file) => treePath(tree, file));
    const row = gitAt(tree)(['check-attr', '-z', 'filter', '--', ...rels]).split('\0');
    return row.length === rels.length * 3 + 1 &&
        rels.every((rel, i) => row[i * 3] === rel && row[i * 3 + 1] === 'filter' && (row[i * 3 + 2] === 'unspecified' || row[i * 3 + 2] === 'unset'));
}

// An attributes file, by any case: a case-blind disk opens `.GITATTRIBUTES` as this one.
export const isAttributes = (file: string): boolean => file.toLowerCase().endsWith(ATTRIBUTES_FILE);
// Whether git's status names no attributes file, in any folder: untracked and ignored ones count. An ignored folder is
// listed by its own name and holds none of the project's.
export function attributesAsHead(tree: string, gitAt: GitIn): boolean
{
    // The status reads a rewritten attributes file through its clean filter: with one named on the root's file, or on a
    // tracked one in any folder, none runs. `ls-files` starts no filter.
    const tracked = gitAt(tree)(['ls-files', '-z', '--', ATTRIBUTES_SPEC]).split('\0').filter(Boolean);
    const named = [...new Set([ATTRIBUTES_FILE, ...tracked])].map((rel) => path.join(tree, rel));
    if (!unfiltered(tree, named, gitAt)) return false;
    const rows = gitAt(tree)([...NO_DRIVER, 'status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching', '--', ATTRIBUTES_SPEC]);
    return !rows.split('\0').some(isAttributes);
}

// Git for Windows ships core.autocrlf=true: git checks a tracked file out with CRLF, while the run's calls carry LF. The
// file is read against the replay in CRLF only where git itself turns this path's LF copy into CRLF on checkout - else
// the CRLF is a change somebody made. What a Write over a file leaves on disk is not known here, so such a file asks.
// `steady` says the attributes that answer for git are not among what the act may lose: a discard reads other ones then.
export function asCheckedOut(held: Buffer, text: string, ops: Op[], tree: string, real: string, gitAt: GitIn, steady: () => boolean): boolean
{
    if (text.includes('\r') || ops.some((op) => op.tool === 'Write')) return false;
    const blob = committed(tree, real, gitAt);
    // A copy with no line end shows no conversion.
    if (blob === null || blob.includes('\r') || !blob.includes('\n')) return false;
    return unfiltered(tree, [real], gitAt) && steady() && committed(tree, real, gitAt, '--filters') === withCrlf(blob) && held.equals(Buffer.from(withCrlf(text), 'utf8'));
}

// Whether the tracked files of one worktree kept their mode: a `chmod` is the user's as much as a line is.
export function modesKept(tree: string, names: string[], gitIn: GitIn): boolean
{
    const rows = gitIn(tree)(['diff', '--raw', '--no-renames', '--no-ext-diff', 'HEAD', '--', ...names.map((name) => `:(top)${name}`)]).split('\n').filter(Boolean);
    return rows.length === names.length && rows.every((row) => { const [was, is] = row.slice(1).split(' '); return was === is; });
}
