// WHAT THE RUN MADE (the user's rule of 2026-12-22): under auto-run the run goes on alone in two cases. A discard in a
// linked worktree this session added loses only work its Write and Edit calls made since the user's newest message; a
// Write, Edit, MultiEdit or NotebookEdit there, or on a file it created, never overwrites what somebody else wrote. No
// shell command and no other tool writes. Main session only, from the run run-messages.mts reads; every doubt asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { TREE_ROW_RE } from './discard-consent.mts';
import { isSecretName } from './plan-status-wip.mts';
import { ALWAYS_ASK_RE, CD_LEAD_RE, CLEAN_ROW, CLOCK_SLACK_MS, CREDENTIAL_NAME_RE, DEADLINE_MS, DOUBLE_FORCE_RE, HOME_STARTS_RE, LOST_MAX, MORE_THAN_ONE_RE, MOVED_TREE_RE, PATH_KEYS, PLAIN_DISCARD_RE, RUN_MADE_OFF, SUBMODULES_RE, TRACKED_XY, TREE_ALWAYS_ASK_RE, UNTRACKED_XY, WRITER_TOOL_RE } from './run-made-constants.mts';
import { asCheckedOut, attributesAsHead, committed, gitUntil, isAttributes, linkedTreeNow, modesKept, treePath } from './run-made-git.mts';
import { isLink, madeBy, realOf, replayed, within } from './run-made-rows.mts';
import type { GitIn, GuardPayload, Lost, Made, Run, Span, TreeLoss } from './run-made-types.mts';
import { runOf } from './run-messages.mts';

export function alwaysAsks(file: string): boolean
{
    const posix = file.replace(/\\/g, '/');
    const name = posix.slice(posix.lastIndexOf('/') + 1);
    return ALWAYS_ASK_RE.test(posix) || CREDENTIAL_NAME_RE.test(name) || isSecretName(posix);
}

export const startsSomething = (file: string): boolean =>
{
    const posix = file.replace(/\\/g, '/');
    return TREE_ALWAYS_ASK_RE.test(posix) || HOME_STARTS_RE.test(posix);
};

// Whether the file's time stands inside one call: nobody has changed it since.
function inSpan(real: string, span: Span | undefined): boolean
{
    if (!span) return false;
    try
    {
        const found = fs.lstatSync(real);
        // A second hard link is another name somebody may keep the file by.
        return found.isFile() && found.nlink === 1 && found.mtimeMs >= span.from && found.mtimeMs <= span.to + CLOCK_SLACK_MS;
    }
    catch { return false; }
}

// The run's worktrees git has been asked about, by their recorded path.
const linked = new WeakMap<Made, Map<string, boolean>>();
// The worktree the run added that holds the path - in the worktree itself, never in a repository inside it or in one of
// the folders that always ask - with the call that added it.
function inRunTree(real: string, made: Made, gitAt: GitIn): { tree: string; span: Span } | null
{
    const known = linked.get(made) ?? new Map<string, boolean>();
    linked.set(made, known);
    for (const [dir, span] of made.trees)
    {
        const tree = realOf(dir);
        if (tree === null || !within(real, tree) || TREE_ALWAYS_ASK_RE.test(treePath(tree, real))) continue;
        const isLinked = known.get(dir) ?? linkedTreeNow(dir, span, gitAt);
        known.set(dir, isLinked);
        let at = real;
        while (at !== tree && !fs.existsSync(path.join(at, '.git'))) at = path.dirname(at);
        if (isLinked && at === tree) return { tree, span };
    }
    return null;
}

// Whether a call came after a message: by the clock and by place in the file, both.
const newer = (call: { from: number; place: number }, at: number, place: number): boolean => call.from > at && call.place > place;

// Whether the file holds, to the character, what the run's calls since `since` leave: replayed over git's copy in a run
// worktree, or over the Write that created it. In a worktree, a file git checked out with CRLF counts in CRLF.
function onlyTheRuns(real: string, made: Made, tree: string | null, gitAt: GitIn, steady: () => boolean, since = -Infinity, sincePlace = -Infinity): boolean
{
    const ops = (made.ops.get(real) ?? []).filter((op) => newer(op, since, sincePlace));
    const text = replayed(ops, () => (tree === null ? null : committed(tree, real, gitAt)));
    if (text === null) return false;
    const held = fs.readFileSync(real);
    return held.equals(Buffer.from(text, 'utf8')) || (tree !== null && asCheckedOut(held, text, ops, tree, real, gitAt, steady));
}

// Whether a create or an edit of this path is the run's. In a worktree it added after the user's newest message: a new
// file, or one that holds only what git and the run's own calls put there. Outside: a file it created, alone changed and
// wrote since that message, unless the path, as named or as resolved, starts or steers something.
function runsWrite(run: Run, abs: string, real: string, judged: unknown, gitAt: GitIn): boolean
{
    if (run.held) return false;
    const made = madeBy(run.rows([path.basename(real)]), judged);
    const found = inRunTree(real, made, gitAt);
    if (found)
    {
        return newer(found.span, run.lastAt, run.lastPlace) && (!fs.existsSync(real)
            || ((inSpan(real, made.wrote.get(real)) || inSpan(real, found.span)) && onlyTheRuns(real, made, found.tree, gitAt, () => attributesAsHead(found.tree, gitAt))));
    }
    if (startsSomething(abs) || startsSomething(real)) return false;
    const wrote = made.wrote.get(real);
    return made.created.has(real) && !!wrote && newer(wrote, run.lastAt, run.lastPlace) && inSpan(real, wrote) && onlyTheRuns(real, made, null, gitAt, () => false);
}

// Every file the losses name, a folder by the files in it; null where there is no list or it runs past LOST_MAX.
function lostFiles(losses: TreeLoss[], topOf: (cwd: string) => string): Lost[] | null
{
    const files: Lost[] = [];
    const add = (file: string, tracked: boolean): boolean =>
    {
        if (!isLink(file) && fs.existsSync(file) && fs.statSync(file).isDirectory()) return fs.readdirSync(file).every((name) => add(path.join(file, name), tracked));
        return files.push({ file, tracked }) <= LOST_MAX;
    };
    for (const loss of losses)
    {
        if (loss.kind !== 'tree' || !loss.cwd) return null;
        for (const row of loss.rows)
        {
            const [, x, y, named = ''] = TREE_ROW_RE.exec(row) ?? [];
            const xy = `${x}${y}`;
            const clean = row.startsWith(CLEAN_ROW);
            if (!clean && xy !== TRACKED_XY && xy !== UNTRACKED_XY) return null;
            const file = clean ? path.resolve(loss.cwd, row.slice(CLEAN_ROW.length)) : path.resolve(topOf(loss.cwd), named);
            if (!add(file, !clean && xy === TRACKED_XY)) return null;
        }
    }
    return files.length ? files : null;
}

// Whether a plain call discards only the run's own work in worktrees it added: every call that made a lost file's content
// newer than the user's newest message, a go-ahead included, what git already holds aside, and nothing else in it. A
// stash never does. `until` bounds its git calls, with a removal check's own deadline where there is one. Never throws.
export function runMadeDiscard(payload: GuardPayload, losses: TreeLoss[], single: boolean, until = Date.now() + DEADLINE_MS): boolean
{
    try
    {
        const command = String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '').trim();
        const bare = command.replace(CD_LEAD_RE, '');
        if (!single || payload.tool_name !== 'Bash' || !PLAIN_DISCARD_RE.test(bare) || MORE_THAN_ONE_RE.test(bare) || MOVED_TREE_RE.test(command) || DOUBLE_FORCE_RE.test(bare) || SUBMODULES_RE.test(command)) return false;
        const gitAt = gitUntil(until);
        const run = runOf(payload, 'guard-catastrophic-rm', RUN_MADE_OFF, 'run-made');
        const files = run && lostFiles(losses.filter((loss) => loss.rows.length), (cwd) => gitAt(cwd)(['rev-parse', '--show-toplevel']).trim());
        if (!run || run.held || !files) return false;
        const made = madeBy(run.rows(files.map((lost) => path.basename(lost.file))), payload.tool_use_id);
        const tracked = new Map<string, string[]>();
        const attributesStay = (): boolean => !files.some((lost) => isAttributes(lost.file));
        for (const lost of files)
        {
            const real = isLink(lost.file) ? null : realOf(lost.file);
            const found = real === null ? null : inRunTree(real, made, gitAt);
            const wrote = real === null ? undefined : made.wrote.get(real);
            if (real === null || !found || !wrote || !newer(wrote, run.seenAt, run.seenPlace) || !inSpan(real, wrote)) return false;
            if (!onlyTheRuns(real, made, lost.tracked ? found.tree : null, gitAt, attributesStay, run.seenAt, run.seenPlace)) return false;
            if (lost.tracked) tracked.set(found.tree, [...tracked.get(found.tree) ?? [], treePath(found.tree, real)]);
        }
        return [...tracked].every(([tree, names]) => modesKept(tree, names, gitAt));
    }
    catch { return false; }
}

// Whether a write call is one of the four file tools, naming one path with no `..` in it.
function fileToolCall(payload: GuardPayload): boolean
{
    const input = (payload.tool_input ?? {}) as Record<string, unknown>;
    if (PATH_KEYS.every((key) => input[key] !== undefined)) return false;
    return WRITER_TOOL_RE.test(String(payload.tool_name ?? '')) && !PATH_KEYS.some((key) => String(input[key] ?? '').split(/[\\/]/).includes('..'));
}

// Whether a create or an edit of this target may run unasked. The caller says what the act is; a delete never comes here.
// Never throws.
export function runMadeWrite(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const real = realOf(abs);
        if (real === null || alwaysAsks(abs) || alwaysAsks(real) || !fileToolCall(payload)) return false;
        const run = runOf(payload, 'guard-cross-project-write', RUN_MADE_OFF, 'run-made');
        return run !== null && runsWrite(run, abs, real, payload.tool_use_id, gitUntil(Date.now() + DEADLINE_MS));
    }
    catch { return false; }
}

// Whether a delete of this file loses the run's own work alone: its Write created the file after the user's newest message,
// and the file holds what the run's calls left, to the character. Never a folder, never a seat's. Never throws.
export function runMadeDelete(payload: GuardPayload, abs: string): boolean
{
    try
    {
        const real = isLink(abs) ? null : realOf(abs);
        if (real === null || !fs.lstatSync(real).isFile() || [abs, real].some((file) => alwaysAsks(file) || startsSomething(file))) return false;
        const run = runOf(payload, 'guard-cross-project-write', RUN_MADE_OFF, 'run-made');
        if (!run || run.held) return false;
        const made = madeBy(run.rows([path.basename(real)]), payload.tool_use_id);
        const wrote = made.wrote.get(real);
        if (!made.created.has(real) || !wrote || !newer(wrote, run.seenAt, run.seenPlace) || !inSpan(real, wrote)) return false;
        return onlyTheRuns(real, made, null, gitUntil(Date.now() + DEADLINE_MS), () => true, run.seenAt, run.seenPlace);
    }
    catch { return false; }
}
