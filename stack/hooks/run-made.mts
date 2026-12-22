// WHAT THE RUN MADE (the user's rule of 2026-12-22): under auto-run the run goes on alone on what it made itself. Time
// and ownership decide: a discard in a linked worktree this session added takes only its own lines, written after the
// user's newest message; a write there never overwrites what somebody else wrote. Main session only, from the run
// run-messages.mts reads; every doubt asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { TREE_ROW_RE } from './discard-consent.mts';
import { isSecretName } from './plan-status-wip.mts';
import { CD_LEAD_RE, isLink, madeBy, realOf, replayed, within } from './run-made-rows.mts';
import type { Made, Span } from './run-made-rows.mts';
import { runOf } from './run-messages.mts';
import type { GuardPayload, Run } from './run-messages.mts';

export { CD_LEAD_RE, realOf, within };

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

interface TreeLoss { kind: string; rows: string[]; cwd?: string | undefined }
interface Lost { file: string; tracked: boolean }
type GitIn = (cwd: string) => (argv: string[]) => string;

// The result row follows what the call wrote; this covers a coarse file system clock.
const CLOCK_SLACK_MS = 1000;
const GIT_TIMEOUT_MS = 5000;
// A discard that would lose more files than this is not read file by file: it asks.
const LOST_MAX = 200;
const DIFF_MAX_BYTES = 2 * 1024 * 1024;
// What makes a command more than one plain call: a second command, a pipe, a substitution or a group.
const MORE_THAN_ONE_RE = /[;&|\n\r`$()]/;
// A discard the run goes on with is a plain git or rm call: nothing may move the work tree it names, no doubled force.
const PLAIN_DISCARD_RE = /^(?:git|rm)[ \t]/;
const MOVED_TREE_RE = /--(?:git-dir|work-tree)|core\.worktree|GIT_[A-Z_]+=/;
const DOUBLE_FORCE_RE = /(?:^|[ \t])-[a-zA-Z]*f[a-zA-Z]*f|(?:^|[ \t])(?:-[a-zA-Z]*f[a-zA-Z]*|--force)[ \t].*(?:^|[ \t])(?:-[a-zA-Z]*f|--force)/;
const CLEAN_ROW = 'clean removes ';
// A tracked file changed in the tree alone, or an untracked one: a staged version is a copy of its own.
const TRACKED_XY = ' M';
const UNTRACKED_XY = '??';
// A write the run goes on with is one plain writer call: no earlier part of the command moves the folder or makes a link.
const PLAIN_WRITER_RE = /^(?:echo|printf|cat|tee|cp|touch|mkdir)(?:[ \t]|$)/;
const CP_OTHER_FLAG_RE = /^cp[ \t](?:.*[ \t])?-(?![fnpvi]+(?:[ \t]|$))/;
const GLOB_RE = /[*?[{]/;
const FILE_WRITE_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit|mcp__.+__(?:write_file|edit_file|append_file|create_directory|copy_file|move_file))$/;
const PATH_KEYS = ['file_path', 'notebook_path', 'path', 'destination'];
// A secret, or a file that switches a guard: always an ask, whoever made the folder or asked for the path.
const ALWAYS_ASK_RE = /(?:^|\/)(?:\.git(?:\/|$)|\.husky(?:\/|$)|\.mcp\.json$|\.claude\/(?:settings[^/]*\.json$|(?:hooks|plugins)(?:\/|$))|\.claude\.json$|\.alfred(?:\/|$)|\.(?:ssh|aws|gnupg|azure|kube|docker)(?:\/|$)|\.env(?:\.[^/]*)?$|[^/]*(?:secret|credential)[^/]*)/i;
// A file name that carries a key, a token, a password or a history.
const CREDENTIAL_NAME_RE = /(?:(?:^|[._-])(?:tokens?|passwords?|passwd)(?:[._-]|$)|^auth\.json$|^hosts\.ya?ml$|\.tfstate(?:\.backup)?$|kubeconfig|keychain|history$|\.(?:pem|key|p12|pfx|jks|keystore|ppk)$|^id_(?:rsa|dsa|ecdsa|ed25519))/i;
// In a run worktree: the folders whose files run by themselves or steer an agent.
const TREE_ALWAYS_ASK_RE = /(?:^|\/)(?:\.git|\.cursor|\.claude|\.vscode|\.github\/workflows)(?:\/|$)/i;
export const RUN_MADE_OFF = 'guard-run-made';

export function alwaysAsks(file: string): boolean
{
    const posix = file.replace(/\\/g, '/');
    return ALWAYS_ASK_RE.test(posix) || CREDENTIAL_NAME_RE.test(posix.slice(posix.lastIndexOf('/') + 1)) || isSecretName(posix);
}

// Whether the file's time stands inside one call: nobody has changed it since.
function inSpan(real: string, span: Span | undefined): boolean
{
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

// The run's worktrees git has been asked about, by their recorded path.
const linked = new WeakMap<Made, Map<string, boolean>>();
// The worktree the run added that holds the path - in the worktree itself, never in a repository inside it or in one of
// the folders that always ask - with the call that added it.
function inRunTree(real: string, made: Made): { tree: string; span: Span } | null
{
    const known = linked.get(made) ?? new Map<string, boolean>();
    linked.set(made, known);
    for (const [dir, span] of made.trees)
    {
        const tree = realOf(dir);
        if (tree === null || !within(real, tree) || TREE_ALWAYS_ASK_RE.test(path.relative(tree, real).replace(/\\/g, '/'))) continue;
        const isLinked = known.get(dir) ?? linkedTreeNow(dir, span);
        known.set(dir, isLinked);
        let at = real;
        while (at !== tree && !fs.existsSync(path.join(at, '.git'))) at = path.dirname(at);
        if (isLinked && at === tree) return { tree, span };
    }
    return null;
}

// git's own copy of a file of the worktree, else null.
function committed(tree: string, real: string, gitAt: (cwd: string) => (argv: string[]) => string): string | null
{
    try { return gitAt(tree)(['cat-file', 'blob', `HEAD:${path.relative(tree, real).replace(/\\/g, '/')}`]); }
    catch { return null; }
}

// Whether the file holds, to the character, what the run's own calls leave: replayed over git's copy in a run worktree,
// or over the Write that created it.
function onlyTheRuns(real: string, made: Made, tree: string | null, gitAt: (cwd: string) => (argv: string[]) => string): boolean
{
    const text = replayed(made.ops.get(real) ?? [], () => (tree === null ? null : committed(tree, real, gitAt)));
    return text !== null && fs.readFileSync(real).equals(Buffer.from(text, 'utf8'));
}

const plainGit = (cwd: string) => (argv: string[]): string =>
{
    const prelude = require('./hook-prelude.mts') as Prelude;
    return execFileSync(...prelude.gitSafe(argv, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: DIFF_MAX_BYTES, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).toString();
};

// Whether a create or an edit of this path is the run's. In a worktree it added after the user's newest message: a new
// file, or one that holds only what git and the run's own calls put there. Outside: a file it created and alone changed.
function runsWrite(run: Run, real: string, judged: unknown): boolean
{
    if (run.banAll) return false;
    const made = madeBy(run.rows, judged);
    const found = inRunTree(real, made);
    if (found)
    {
        return found.span.from > run.lastAt && (!fs.existsSync(real)
            || ((inSpan(real, made.wrote.get(real)) || inSpan(real, found.span)) && onlyTheRuns(real, made, found.tree, plainGit)));
    }
    return made.created.has(real) && inSpan(real, made.wrote.get(real)) && onlyTheRuns(real, made, null, plainGit);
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

// Whether the tracked files of one worktree kept their mode: a `chmod` is the user's as much as a line is.
function modesKept(tree: string, names: string[], gitIn: GitIn): boolean
{
    const rows = gitIn(tree)(['diff', '--raw', '--no-renames', '--no-ext-diff', 'HEAD', '--', ...names.map((name) => `:(top)${name}`)]).split('\n').filter(Boolean);
    return rows.length === names.length && rows.every((row) => { const [was, is] = row.slice(1).split(' '); return was === is; });
}

// Whether a plain call discards only the run's own work in worktrees it added: each lost file written by the run's last
// call after the user's newest message, and holding nothing else. A stash never does. Never throws.
export function runMadeDiscard(payload: GuardPayload, losses: TreeLoss[], single: boolean, gitIn: GitIn): boolean
{
    try
    {
        const command = String((payload.tool_input as { command?: unknown } | null | undefined)?.command ?? '').trim();
        const bare = command.replace(CD_LEAD_RE, '');
        if (!single || payload.tool_name !== 'Bash' || !PLAIN_DISCARD_RE.test(bare) || MORE_THAN_ONE_RE.test(bare) || MOVED_TREE_RE.test(command) || DOUBLE_FORCE_RE.test(bare)) return false;
        const run = runOf(payload, 'guard-catastrophic-rm', RUN_MADE_OFF, 'run-made');
        const files = run && lostFiles(losses.filter((loss) => loss.rows.length), (cwd) => gitIn(cwd)(['rev-parse', '--show-toplevel']).trim());
        if (!run || run.banAll || !files) return false;
        const made = madeBy(run.rows, payload.tool_use_id);
        const tracked = new Map<string, string[]>();
        for (const lost of files)
        {
            const real = isLink(lost.file) ? null : realOf(lost.file);
            const found = real === null ? null : inRunTree(real, made);
            const wrote = real === null ? undefined : made.wrote.get(real);
            if (real === null || !found || !wrote || !(wrote.from > run.lastAt) || !inSpan(real, wrote)) return false;
            if (!onlyTheRuns(real, made, lost.tracked ? found.tree : null, gitIn)) return false;
            if (lost.tracked) tracked.set(found.tree, [...tracked.get(found.tree) ?? [], path.relative(found.tree, real).replace(/\\/g, '/')]);
        }
        return [...tracked].every(([tree, names]) => modesKept(tree, names, gitIn));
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
        return run !== null && runsWrite(run, real, payload.tool_use_id);
    }
    catch { return false; }
}
