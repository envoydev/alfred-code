// WHAT THE RUN MADE (the user's rule of 2026-12-22): under auto-run the run goes on alone on what it made itself - a
// discard in a linked worktree this session added, and a create or an edit there or of a file its own Write call created.
// Main session only, read from the transcript (discard-consent.mts, its one reader and tail cap); every doubt asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { TREE_ROW_RE, resultsOf, transcriptRows } from './discard-consent.mts';
import type { TranscriptRow } from './discard-consent.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

// What the session made: each linked worktree it added, with the time of that call's result, and each file its Write created.
interface Made { trees: Map<string, number>; files: Set<string> }
export type RunMadeKind = 'tree' | 'file';
export interface GuardPayload { tool_name?: unknown; tool_input?: unknown; transcript_path?: unknown; cwd?: unknown; agent_id?: unknown; session_id?: unknown }
interface TreeLoss { kind: string; rows: string[]; cwd?: string | undefined }

// One literal shell word: single quoted, double quoted with nothing the shell expands, or bare with no operator, glob,
// variable, `~` or escape, and no leading `-`.
const WORD = String.raw`(?:'[^'\n]*'|"[^"$\x60\\\n]*"|[^\s;&|<>$\x60*?\[\]{}()'"\\~#!-][^\s;&|<>$\x60*?\[\]{}()'"\\~#!]*)`;
const CD_LEAD = String.raw`(?:cd[ \t]+(${WORD})[ \t]*&&[ \t]*)?`;
export const CD_LEAD_RE = new RegExp(`^${CD_LEAD}`);
// The options that keep the add plain: a new branch, detached, quiet - before or after the path, never a force or `-B`.
const ADD_OPTION = String.raw`(?:[ \t]+-b[ \t]+[\w./][\w./-]*|[ \t]+(?:--detach|--quiet|-q))*`;
const TREE_ADD_RE = new RegExp(`^${CD_LEAD}git[ \\t]+worktree[ \\t]+add${ADD_OPTION}[ \\t]+(${WORD})${ADD_OPTION}(?:[ \\t]+[\\w./@^~][\\w./@^~-]*)?${ADD_OPTION}$`);
const TREE_REMOVE_RE = new RegExp(`^${CD_LEAD}git(?:[ \\t]+-C[ \\t]+(${WORD}))?[ \\t]+worktree[ \\t]+remove(?:[ \\t]+(?:--force|-f))*[ \\t]+(${WORD})$`);
// Any text that may take a worktree away: what is not the plain form above takes every recorded one with it.
const TREE_UNMADE_RE = /\bworktree\b[\s\S]*\b(?:remove|move)\b/;
// The result row follows the write of the worktree's `.git` file; this covers a coarse file system clock.
const TREE_CLOCK_SLACK_MS = 1000;
const GIT_TIMEOUT_MS = 5000;
// What makes a command more than one plain call: a second command, a pipe, a substitution or a group.
const MORE_THAN_ONE_RE = /[;&|\n\r`$()]/;
// A discard the run goes on with is a plain git call: nothing may move the work tree it names, and no doubled force.
const PLAIN_GIT_RE = /^git[ \t]/;
const MOVED_TREE_RE = /--(?:git-dir|work-tree)|core\.worktree|GIT_[A-Z_]+=/;
const DOUBLE_FORCE_RE = /(?:^|[ \t])-[a-zA-Z]*f[a-zA-Z]*f|(?:^|[ \t])(?:-[a-zA-Z]*f[a-zA-Z]*|--force)[ \t].*(?:^|[ \t])(?:-[a-zA-Z]*f|--force)/;
const CLEAN_ROW = 'clean removes ';
// A write the run goes on with is one plain writer call: no earlier part of the command moves the folder or makes a link.
const PLAIN_WRITER_RE = /^(?:echo|printf|cat|tee|cp|touch|mkdir)(?:[ \t]|$)/;
const CP_OTHER_FLAG_RE = /^cp[ \t](?:.*[ \t])?-(?![fnpvi]+(?:[ \t]|$))/;
const GLOB_RE = /[*?[{]/;
const FILE_WRITE_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit|mcp__.+__(?:write_file|edit_file|append_file|create_directory|copy_file|move_file))$/;
const PATH_KEYS = ['file_path', 'notebook_path', 'path', 'destination'];
// A secret, or a file that switches a guard: always an ask, whoever made the folder or asked for the path.
const ALWAYS_ASK_RE = /(?:^|\/)(?:\.git(?:\/|$)|\.claude\/(?:settings[^/]*\.json$|hooks(?:\/|$))|\.claude\.json$|\.alfred(?:\/|$)|\.(?:ssh|aws|gnupg|azure|kube|docker)(?:\/|$)|\.(?:netrc|npmrc|pypirc)$|\.env(?:\.[^/]*)?$|[^/]*(?:secret|credential)[^/]*|[^/]+\.(?:pem|key|pfx|p12)$)/i;
export const RUN_MADE_OFF = 'guard-run-made';

export const alwaysAsks = (file: string): boolean => ALWAYS_ASK_RE.test(file.replace(/\\/g, '/'));
const literal = (word: string | undefined): string => String(word ?? '').replace(/^(['"])([\s\S]*)\1$/, '$2');
// The folder a `cd` or `-C` word names, against the folder before it; null where neither says.
const folderOf = (base: string | null, word: string | undefined): string | null =>
{
    if (!word) return base;
    const dir = literal(word);
    return path.isAbsolute(dir) ? path.resolve(dir) : base ? path.resolve(base, dir) : null;
};

// A later removal or move takes its worktree out of the list; one that is not a plain `git worktree remove` takes all.
function unmake(made: Made, command: string, cwd: string | null): void
{
    if (!TREE_UNMADE_RE.test(command)) return;
    const found = TREE_REMOVE_RE.exec(command);
    const named = found ? folderOf(folderOf(folderOf(cwd, found[1]), found[2]), found[3]) : null;
    if (named === null) made.trees.clear();
    else made.trees.delete(named);
}

function madeBy(rows: TranscriptRow[]): Made
{
    const results = resultsOf(rows);
    const made: Made = { trees: new Map(), files: new Set() };
    for (const row of rows)
    {
        const content = row && row.type === 'assistant' && row.message && row.message.content;
        if (!Array.isArray(content)) continue;
        const cwd = typeof row.cwd === 'string' && path.isAbsolute(row.cwd) ? row.cwd : null;
        for (const block of content)
        {
            if (!block || block.type !== 'tool_use' || !block.input) continue;
            const command = String(block.input.command || '').trim();
            if (command) unmake(made, command, cwd);
            const done = block.id === undefined ? undefined : results.get(block.id);
            if (row.isSidechain || !done || done.isError) continue;
            const file = block.input.file_path;
            if (block.name === 'Write' && done.result?.type === 'create' && file && path.isAbsolute(file)) made.files.add(path.resolve(file));
            if (block.name !== 'Bash' || block.input.run_in_background) continue;
            const add = TREE_ADD_RE.exec(command);
            const dir = add ? folderOf(folderOf(cwd, add[1]), add[2]) : null;
            if (dir !== null && Number.isFinite(done.at)) made.trees.set(dir, done.at);
        }
    }
    return made;
}

// The real path: the deepest part that exists, resolved, with the rest re-attached. Null for an entry that is there and
// resolves nowhere - a dangling link leads out unseen.
export function realOf(target: string): string | null
{
    try { return fs.realpathSync.native(target); }
    catch
    {
        try { fs.lstatSync(target); return null; }
        catch
        {
            const parent = path.dirname(target);
            if (parent === target) return target;
            const above = realOf(parent);
            return above === null ? null : path.join(above, path.basename(target));
        }
    }
}
const isLink = (file: string): boolean => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };
export const within = (target: string, dir: string): boolean => target === dir || target.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

// Whether git says the folder is the top of a linked worktree now, made no later than the call that added it.
function linkedTreeNow(dir: string, addedAt: number): boolean
{
    try
    {
        if (isLink(dir)) return false;
        const gitFile = fs.lstatSync(path.join(dir, '.git'));
        if (!gitFile.isFile() || gitFile.mtimeMs > addedAt + TREE_CLOCK_SLACK_MS) return false;
        const prelude = require('./hook-prelude.mts') as Prelude;
        const ask = prelude.gitSafe(['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'], { cwd: dir, timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const [top = '', gitDir = '', common = ''] = execFileSync(...ask).toString().split(/\r?\n/);
        const real = realOf(dir);
        return real !== null && top !== '' && common !== '' && realOf(top) === real && realOf(path.resolve(dir, gitDir)) !== realOf(path.resolve(dir, common));
    }
    catch { return false; }
}

// Whether the path lies in a worktree the run added: in the worktree itself, never in a repository or worktree inside it.
function inRunTree(real: string, made: Made): boolean
{
    for (const [dir, addedAt] of made.trees)
    {
        const tree = realOf(dir);
        if (tree === null || !within(real, tree) || path.relative(tree, real).split(path.sep).includes('.git') || !linkedTreeNow(dir, addedAt)) continue;
        let at = real;
        while (at !== tree && !fs.existsSync(path.join(at, '.git'))) at = path.dirname(at);
        if (at === tree) return true;
    }
    return false;
}

// What makes the target this run's own, judged by its real path: 'tree' in a linked worktree it added, 'file' a file its
// own Write call created, else null.
export function runMade(rows: TranscriptRow[], target: string, cwd: string): RunMadeKind | null
{
    const real = realOf(path.resolve(cwd, target));
    if (real === null) return null;
    const made = madeBy(rows);
    if (inRunTree(real, made)) return 'tree';
    return [...made.files].some((file) => !isLink(file) && realOf(file) === real) ? 'file' : null;
}

// Whether an act may be judged for running unasked: the main session under auto-run, with a transcript and the part on.
export function mayGoOn(payload: GuardPayload, hook: string, off: string, part: string): boolean
{
    const prelude = require('./hook-prelude.mts') as Prelude;
    const input = payload as Parameters<Prelude['autoRunFor']>[0];
    if (payload.agent_id || typeof payload.transcript_path !== 'string' || !payload.transcript_path) return false;
    return !prelude.hookDisabled(off) && !prelude.partOff(hook, part) && prelude.autoRunFor(input) && !prelude.pluginWalkNow(input);
}
const rowsFor = (payload: GuardPayload, hook: string): TranscriptRow[] =>
    (mayGoOn(payload, hook, RUN_MADE_OFF, 'run-made') ? transcriptRows(payload.transcript_path as string) : []);

// Whether a plain git call discards only work that lies in worktrees the run added. A stash never does. Never throws.
export function runMadeDiscard(payload: GuardPayload, losses: TreeLoss[], single: boolean, topOf: (cwd: string) => string): boolean
{
    try
    {
        const command = String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '').trim();
        const bare = command.replace(CD_LEAD_RE, '');
        if (!single || payload.tool_name !== 'Bash' || !PLAIN_GIT_RE.test(bare) || MORE_THAN_ONE_RE.test(bare) || MOVED_TREE_RE.test(command) || DOUBLE_FORCE_RE.test(bare)) return false;
        const lost = losses.filter((loss) => loss.rows.length);
        if (!lost.length || lost.some((loss) => loss.kind !== 'tree' || !loss.cwd)) return false;
        const rows = rowsFor(payload, 'guard-catastrophic-rm');
        if (!rows.length) return false;
        return lost.every((loss) =>
        {
            const cwd = loss.cwd as string;
            const top = topOf(cwd);
            if (runMade(rows, top, cwd) !== 'tree') return false;
            return loss.rows.every((row) =>
            {
                if (row.startsWith(CLEAN_ROW)) return runMade(rows, row.slice(CLEAN_ROW.length), cwd) === 'tree';
                const files = TREE_ROW_RE.exec(row)?.[3]?.split(' -> ');
                return Boolean(files) && (files as string[]).every((file) => runMade(rows, file, top) === 'tree');
            });
        });
    }
    catch { return false; }
}

// Whether a write call has a form the run may go on with: a file tool, or one plain writer command; no `..` either way.
export function plainWriteCall(payload: GuardPayload, abs: string): boolean
{
    const input = (payload.tool_input ?? {}) as Record<string, unknown>;
    const tool = String(payload.tool_name ?? '');
    if (PATH_KEYS.some((key) => String(input[key] ?? '').split(/[\\/]/).includes('..'))) return false;
    if (tool !== 'Bash') return FILE_WRITE_TOOL_RE.test(tool);
    const command = String(input.command ?? '').trim();
    const bare = command.replace(CD_LEAD_RE, '');
    return !MORE_THAN_ONE_RE.test(bare) && !command.includes('..') && !GLOB_RE.test(abs) && PLAIN_WRITER_RE.test(bare) && !CP_OTHER_FLAG_RE.test(bare);
}

// Whether a create or an edit of this target may run unasked: it lies in a worktree the run added, or is a file its own
// Write call created. The caller says what the act is; a delete never comes here. Never throws.
export function runMadeWrite(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const real = realOf(abs);
        if (real === null || alwaysAsks(abs) || alwaysAsks(real) || !plainWriteCall(payload, abs)) return false;
        const rows = rowsFor(payload, 'guard-cross-project-write');
        return rows.length > 0 && runMade(rows, abs, abs) !== null;
    }
    catch { return false; }
}
