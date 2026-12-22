// WHAT THE RUN MADE (the user's rule of 2026-12-22): under auto-run the run goes on alone on what it made itself - a
// discard in a linked worktree this session added, and a create or an edit there or of a file its own Write call created.
// Ownership is read strictly: a file is the run's only while its time stands inside the run's own last Write or Edit call
// that names it. Main session only, from the run run-messages.mts reads; every doubt asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { TREE_ROW_RE, resultsOf } from './discard-consent.mts';
import type { TranscriptRow } from './discard-consent.mts';
import { isSecretName } from './plan-status-wip.mts';
import { HELD_RE, runOf, sentencesOf } from './run-messages.mts';
import type { GuardPayload, Run } from './run-messages.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

// One call's time: its own row's, and its result row's.
interface Span { from: number; to: number }
// What the session made: each linked worktree it added, each file its Write created, and the last Write or Edit of each.
interface Made { trees: Map<string, Span>; created: Set<string>; wrote: Map<string, Span>; linked: Map<string, boolean> }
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
// A command that removes, moves or records a file: one that names a created file ends the run's claim on it.
const TAKER_RE = /(?:^|[\s;&|(`/])(?:rm|mv|git|rmdir|unlink|del|Remove-Item|Move-Item)(?=[\s;)`]|$)/i;
const WRITER_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;
// The result row follows what the call wrote; this covers a coarse file system clock.
const CLOCK_SLACK_MS = 1000;
const GIT_TIMEOUT_MS = 5000;
// A discard that would lose more files than this is not read file by file: it asks.
const LOST_MAX = 200;
// What makes a command more than one plain call: a second command, a pipe, a substitution or a group.
const MORE_THAN_ONE_RE = /[;&|\n\r`$()]/;
// A discard the run goes on with is a plain git call: nothing may move the work tree it names, and no doubled force.
const PLAIN_GIT_RE = /^git[ \t]/;
const MOVED_TREE_RE = /--(?:git-dir|work-tree)|core\.worktree|GIT_[A-Z_]+=/;
const DOUBLE_FORCE_RE = /(?:^|[ \t])-[a-zA-Z]*f[a-zA-Z]*f|(?:^|[ \t])(?:-[a-zA-Z]*f[a-zA-Z]*|--force)[ \t].*(?:^|[ \t])(?:-[a-zA-Z]*f|--force)/;
const CLEAN_ROW = 'clean removes ';
// A tracked file changed in the tree alone, or an untracked one: a staged version is a copy of its own.
const LOST_XY = new Set([' M', '??']);
// A write the run goes on with is one plain writer call: no earlier part of the command moves the folder or makes a link.
const PLAIN_WRITER_RE = /^(?:echo|printf|cat|tee|cp|touch|mkdir)(?:[ \t]|$)/;
const CP_OTHER_FLAG_RE = /^cp[ \t](?:.*[ \t])?-(?![fnpvi]+(?:[ \t]|$))/;
const GLOB_RE = /[*?[{]/;
const FILE_WRITE_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit|mcp__.+__(?:write_file|edit_file|append_file|create_directory|copy_file|move_file))$/;
const PATH_KEYS = ['file_path', 'notebook_path', 'path', 'destination'];
// A secret, or a file that switches a guard: always an ask, whoever made the folder or asked for the path.
const ALWAYS_ASK_RE = /(?:^|\/)(?:\.git(?:\/|$)|\.husky(?:\/|$)|\.mcp\.json$|\.claude\/(?:settings[^/]*\.json$|(?:hooks|plugins)(?:\/|$))|\.claude\.json$|\.alfred(?:\/|$)|\.(?:ssh|aws|gnupg|azure|kube|docker)(?:\/|$)|\.env(?:\.[^/]*)?$|[^/]*(?:secret|credential)[^/]*)/i;
export const RUN_MADE_OFF = 'guard-run-made';

export function alwaysAsks(file: string): boolean
{
    const posix = file.replace(/\\/g, '/');
    return ALWAYS_ASK_RE.test(posix) || isSecretName(posix);
}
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

// One read of the rows for one call, whatever the number of files judged.
const mades = new WeakMap<TranscriptRow[], Made>();
function madeBy(rows: TranscriptRow[]): Made
{
    const known = mades.get(rows);
    if (known) return known;
    const results = resultsOf(rows);
    const made: Made = { trees: new Map(), created: new Set(), wrote: new Map(), linked: new Map() };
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
            if (TAKER_RE.test(command)) for (const file of made.created) if (command.includes(path.basename(file))) made.created.delete(file);
            const done = block.id === undefined ? undefined : results.get(block.id);
            if (row.isSidechain || !done || done.isError) continue;
            const span = { from: Date.parse(String(row.timestamp)), to: done.at };
            const file = block.input.file_path;
            if (WRITER_TOOL_RE.test(String(block.name)) && file && path.isAbsolute(file) && !isLink(file))
            {
                const real = realOf(file);
                if (real === null) continue;
                made.wrote.set(real, span);
                if (block.name === 'Write' && done.result?.type === 'create') made.created.add(real);
            }
            if (block.name !== 'Bash' || block.input.run_in_background) continue;
            const add = TREE_ADD_RE.exec(command);
            const dir = add ? folderOf(folderOf(cwd, add[1]), add[2]) : null;
            if (dir !== null) made.trees.set(dir, span);
        }
    }
    mades.set(rows, made);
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

// Whether a file's time stands inside the run's own last Write or Edit of it: nobody has changed it since.
function stamped(made: Made, real: string): boolean
{
    const span = made.wrote.get(real);
    if (!span) return false;
    try
    {
        const found = fs.lstatSync(real);
        return found.isFile() && found.mtimeMs >= span.from && found.mtimeMs <= span.to + CLOCK_SLACK_MS;
    }
    catch { return false; }
}

// Whether git says the folder is the top of a linked worktree now, the one the call added: its `.git` file is no older and
// no newer than that call.
function linkedTreeNow(dir: string, span: Span): boolean
{
    try
    {
        if (isLink(dir)) return false;
        const gitFile = fs.lstatSync(path.join(dir, '.git'));
        if (!gitFile.isFile() || !(gitFile.mtimeMs >= span.from && gitFile.mtimeMs <= span.to + CLOCK_SLACK_MS)) return false;
        const prelude = require('./hook-prelude.mts') as Prelude;
        const ask = prelude.gitSafe(['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'], { cwd: dir, timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const [top = '', gitDir = '', common = ''] = execFileSync(...ask).toString().split(/\r?\n/);
        const real = realOf(dir);
        return real !== null && top !== '' && common !== '' && realOf(top) === real && realOf(path.resolve(dir, gitDir)) !== realOf(path.resolve(dir, common));
    }
    catch { return false; }
}

// The worktree the run added that holds the path - in the worktree itself, never in a repository inside it - else null.
function inRunTree(real: string, made: Made): string | null
{
    for (const [dir, span] of made.trees)
    {
        const tree = realOf(dir);
        if (tree === null || !within(real, tree) || path.relative(tree, real).split(path.sep).includes('.git')) continue;
        const linked = made.linked.get(dir) ?? linkedTreeNow(dir, span);
        made.linked.set(dir, linked);
        let at = real;
        while (at !== tree && !fs.existsSync(path.join(at, '.git'))) at = path.dirname(at);
        if (linked && at === tree) return tree;
    }
    return null;
}

// Whether the message that started the run takes this target back: a refusal in a sentence that names it, a folder on its
// way from `top`, or the word 'worktree'. A later message needs no name (run-messages.mts).
function heldAtStart(run: Run, top: string, target: string): boolean
{
    const names = [path.basename(top), ...path.relative(top, target).split(path.sep).filter(Boolean)];
    return run.starts.some((text) => sentencesOf(text).some((s) => HELD_RE.test(s) && (/worktree/i.test(s) || names.some((name) => s.includes(name)))));
}

// Whether a create or an edit of this path is the run's: in a worktree it added, or a file it created and alone changed.
function runsWrite(run: Run, real: string): boolean
{
    const made = madeBy(run.rows);
    const top = inRunTree(real, made);
    if (top !== null) return !heldAtStart(run, top, real);
    return made.created.has(real) && stamped(made, real) && !heldAtStart(run, path.dirname(real), real);
}

// Every file the losses name, a folder by the files in it; null where there is no list or it runs past LOST_MAX.
function lostFiles(losses: TreeLoss[], topOf: (cwd: string) => string): string[] | null
{
    const files: string[] = [];
    const add = (file: string): boolean =>
    {
        if (!isLink(file) && fs.existsSync(file) && fs.statSync(file).isDirectory()) return fs.readdirSync(file).every((name) => add(path.join(file, name)));
        return files.push(file) <= LOST_MAX;
    };
    for (const loss of losses)
    {
        if (loss.kind !== 'tree' || !loss.cwd) return null;
        for (const row of loss.rows)
        {
            const [, x, y, named = ''] = TREE_ROW_RE.exec(row) ?? [];
            const listed = row.startsWith(CLEAN_ROW) ? [path.resolve(loss.cwd, row.slice(CLEAN_ROW.length))]
                : LOST_XY.has(`${x}${y}`) ? [path.resolve(topOf(loss.cwd), named)] : null;
            if (!listed || !listed.every(add)) return null;
        }
    }
    return files.length ? files : null;
}

// Whether a plain git call discards only the run's own work in worktrees it added. A stash never does. Never throws.
export function runMadeDiscard(payload: GuardPayload, losses: TreeLoss[], single: boolean, topOf: (cwd: string) => string): boolean
{
    try
    {
        const command = String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '').trim();
        const bare = command.replace(CD_LEAD_RE, '');
        if (!single || payload.tool_name !== 'Bash' || !PLAIN_GIT_RE.test(bare) || MORE_THAN_ONE_RE.test(bare) || MOVED_TREE_RE.test(command) || DOUBLE_FORCE_RE.test(bare)) return false;
        const run = runOf(payload, 'guard-catastrophic-rm', RUN_MADE_OFF, 'run-made');
        const files = run && lostFiles(losses.filter((loss) => loss.rows.length), topOf);
        if (!run || !files) return false;
        const made = madeBy(run.rows);
        return files.every((file) =>
        {
            const real = isLink(file) ? null : realOf(file);
            const top = real === null ? null : inRunTree(real, made);
            return real !== null && top !== null && stamped(made, real) && !heldAtStart(run, top, real);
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

// Whether a create or an edit of this target may run unasked. The caller says what the act is; a delete never comes here.
// Never throws.
export function runMadeWrite(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const real = realOf(abs);
        if (real === null || alwaysAsks(abs) || alwaysAsks(real) || !plainWriteCall(payload, abs)) return false;
        const run = runOf(payload, 'guard-cross-project-write', RUN_MADE_OFF, 'run-made');
        return run !== null && runsWrite(run, real);
    }
    catch { return false; }
}
