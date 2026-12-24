// WHAT THE RUN MADE (the user's rule of 2026-12-22): under auto-run the run goes on alone in two cases. A discard in a
// linked worktree this session added loses only work its Write and Edit calls made since the user's newest message; a
// Write, Edit, MultiEdit or NotebookEdit there, or on a file it created, never overwrites what somebody else wrote. No
// shell command and no other tool writes. Main session only, from the run run-messages.mts reads; every doubt asks.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { TREE_ROW_RE } from './discard-consent.mts';
import { isSecretName } from './plan-status-wip.mts';
import { CD_LEAD_RE, isLink, madeBy, realOf, replayed, within } from './run-made-rows.mts';
import type { Made, Op, Span } from './run-made-rows.mts';
import { runOf } from './run-messages.mts';
import type { GuardPayload, Run } from './run-messages.mts';

const require = createRequire(import.meta.url);
type Prelude = typeof import('./hook-prelude.mts');

interface TreeLoss { kind: string; rows: string[]; cwd?: string | undefined }
interface Lost { file: string; tracked: boolean }
type GitIn = (cwd: string) => (argv: string[]) => string;

// The result row follows what the call wrote; this covers a coarse file system clock.
const CLOCK_SLACK_MS = 1000;
// One deadline for every git call of one judged act, and the most one call takes of it.
const DEADLINE_MS = 10000;
const GIT_TIMEOUT_MS = 5000;
// A discard that would lose more files than this is not read file by file: it asks.
const LOST_MAX = 200;
const DIFF_MAX_BYTES = 2 * 1024 * 1024;
// What makes a command more than one plain call: a second command, a pipe, a redirect, a substitution or a group.
const MORE_THAN_ONE_RE = /[;&|<>\n\r`$()]/;
// A submodule may be told to show no change (`ignore=all`), so a discard that goes into submodules is not judged.
const SUBMODULES_RE = /(?:^|[ \t])--rec[\w-]*|submodule\.recurse/;
// A discard the run goes on with is a plain git or rm call: nothing may move the work tree it names, no doubled force.
const PLAIN_DISCARD_RE = /^(?:git|rm)[ \t]/;
const MOVED_TREE_RE = /--(?:git-dir|work-tree)|core\.worktree|GIT_[A-Z_]+=/;
const DOUBLE_FORCE_RE = /(?:^|[ \t])-[a-zA-Z]*f[a-zA-Z]*f|(?:^|[ \t])(?:-[a-zA-Z]*f[a-zA-Z]*|--force)[ \t].*(?:^|[ \t])(?:-[a-zA-Z]*f|--force)/;
const CLEAN_ROW = 'clean removes ';
// A tracked file changed in the tree alone, or an untracked one: a staged version is a copy of its own.
const TRACKED_XY = ' M';
const UNTRACKED_XY = '??';
// The tools whose whole content stands in the call: the only ones whose write goes on.
const FILE_WRITE_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;
const PATH_KEYS = ['file_path', 'notebook_path'];
// A secret, a file that switches a guard or one that steers an agent: always an ask, whoever made the folder.
const ALWAYS_ASK_RE = /(?:^|\/)(?:\.git(?:\/|$)|\.husky(?:\/|$)|\.mcp\.json$|\.claude\/(?:settings[^/]*\.json$|(?:hooks|plugins)(?:\/|$))|\.claude\.json$|(?:CLAUDE|CLAUDE\.local|AGENTS)\.md$|\.cursorrules$|\.alfred(?:\/|$)|\.(?:ssh|aws|gnupg|azure|kube|docker)(?:\/|$)|\.env(?:\.[^/]*)?$|[^/]*(?:secret|credential)[^/]*)/iu;
// A file name that carries a key, a token, a password or a history.
const CREDENTIAL_NAME_RE = /(?:(?:^|[._-])(?:tokens?|passwords?|passwd)(?:[._-]|$)|^auth\.json$|^hosts\.ya?ml$|\.tfstate(?:\.backup)?$|kubeconfig|keychain|history$|\.(?:pem|key|p12|pfx|jks|keystore|ppk)$|^id_(?:rsa|dsa|ecdsa|ed25519))/iu;
// What runs by itself or steers an agent, in a run worktree and outside one.
const TREE_ALWAYS_ASK_RE = /(?:^|\/)(?:\.git|\.cursor|\.claude|\.vscode|\.codex|\.gemini|\.githooks|\.circleci|\.github\/(?:workflows|actions|copilot-instructions\.md)|\.?lefthook(?:-local)?\.ya?ml|\.pre-commit-config\.yaml|\.gitlab-ci\.yml|Jenkinsfile|GEMINI\.md|\.windsurfrules)(?:\/|$)/iu;
// Outside a worktree also: a shell or login file, and a folder the machine starts things from.
const HOME_STARTS_RE = /(?:^|\/)(?:\.(?:zshrc|zshenv|zprofile|zlogin|bashrc|bash_profile|bash_login|profile|gitconfig)$|[^/]*profile\.ps1$|(?:\.config\/(?:git|systemd|fish)|Library\/Launch(?:Agents|Daemons)|\.local\/bin|Start Menu\/Programs\/Startup|crontabs?|cron(?:\.[a-z]+)?)(?:\/|$))/iu;
export const RUN_MADE_OFF = 'guard-run-made';

function alwaysAsks(file: string): boolean
{
    const posix = file.replace(/\\/g, '/');
    const name = posix.slice(posix.lastIndexOf('/') + 1);
    return ALWAYS_ASK_RE.test(posix) || CREDENTIAL_NAME_RE.test(name) || isSecretName(posix);
}

const startsSomething = (file: string): boolean =>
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

// Whether git says the folder is the top of a linked worktree now, the one the call added: its `.git` file is no older and
// no newer than that call.
function linkedTreeNow(dir: string, span: Span, gitAt: GitIn): boolean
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
        if (tree === null || !within(real, tree) || TREE_ALWAYS_ASK_RE.test(path.relative(tree, real).replace(/\\/g, '/'))) continue;
        const isLinked = known.get(dir) ?? linkedTreeNow(dir, span, gitAt);
        known.set(dir, isLinked);
        let at = real;
        while (at !== tree && !fs.existsSync(path.join(at, '.git'))) at = path.dirname(at);
        if (isLinked && at === tree) return { tree, span };
    }
    return null;
}

// git's own copy of a file of the worktree, else null: as git holds it, or (`--filters`) as git checks it out.
function committed(tree: string, real: string, gitAt: GitIn, as: 'blob' | '--filters' = 'blob'): string | null
{
    try { return gitAt(tree)([...NO_DRIVER, 'cat-file', as, `HEAD:${path.relative(tree, real).replace(/\\/g, '/')}`]); }
    catch { return null; }
}

// Whether a call came after a message: by the clock and by place in the file, both.
const newer = (call: { from: number; place: number }, at: number, place: number): boolean => call.from > at && call.place > place;

const withCrlf = (text: string): string => text.replace(/\n/g, '\r\n');

// git prints `unspecified` and `unset` both for no filter and for a driver a project gave that name, so no program is
// left to a driver of either name. An empty command is no filter.
const NO_DRIVER = ['unspecified', 'unset'].flatMap((name) => ['clean', 'smudge', 'process'].flatMap((key) => ['-c', `filter.${name}.${key}=`]));

// Whether git names no filter for any of the paths. `cat-file --filters` and a status run a filter's program, and a
// guard starts no command a project chooses.
function unfiltered(tree: string, files: string[], gitAt: GitIn): boolean
{
    const rels = files.map((file) => path.relative(tree, file).replace(/\\/g, '/'));
    const row = gitAt(tree)(['check-attr', '-z', 'filter', '--', ...rels]).split('\0');
    return row.length === rels.length * 3 + 1 &&
        rels.every((rel, i) => row[i * 3] === rel && row[i * 3 + 1] === 'filter' && (row[i * 3 + 2] === 'unspecified' || row[i * 3 + 2] === 'unset'));
}

// An attributes file, by any case: a case-blind disk opens `.GITATTRIBUTES` as this one.
const isAttributes = (file: string): boolean => file.toLowerCase().endsWith('.gitattributes');
// Whether git's status names no attributes file, in any folder: untracked and ignored ones count. An ignored folder is
// listed by its own name and holds none of the project's.
function attributesAsHead(tree: string, gitAt: GitIn): boolean
{
    // The status reads a rewritten attributes file through its clean filter: with one named on the root's file, or on a
    // tracked one in any folder, none runs. `ls-files` starts no filter.
    const spec = ':(top,glob,icase)**/.gitattributes';
    const tracked = gitAt(tree)(['ls-files', '-z', '--', spec]).split('\0').filter(Boolean);
    const named = [...new Set(['.gitattributes', ...tracked])].map((rel) => path.join(tree, rel));
    if (!unfiltered(tree, named, gitAt)) return false;
    const rows = gitAt(tree)([...NO_DRIVER, 'status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching', '--', spec]);
    return !rows.split('\0').some(isAttributes);
}

// Git for Windows ships core.autocrlf=true: git checks a tracked file out with CRLF, while the run's calls carry LF. The
// file is read against the replay in CRLF only where git itself turns this path's LF copy into CRLF on checkout - else
// the CRLF is a change somebody made. What a Write over a file leaves on disk is not known here, so such a file asks.
// `steady` says the attributes that answer for git are not among what the act may lose: a discard reads other ones then.
function asCheckedOut(held: Buffer, text: string, ops: Op[], tree: string, real: string, gitAt: GitIn, steady: () => boolean): boolean
{
    if (text.includes('\r') || ops.some((op) => op.tool === 'Write')) return false;
    const blob = committed(tree, real, gitAt);
    // A copy with no line end shows no conversion.
    if (blob === null || blob.includes('\r') || !blob.includes('\n')) return false;
    return unfiltered(tree, [real], gitAt) && steady() && committed(tree, real, gitAt, '--filters') === withCrlf(blob) && held.equals(Buffer.from(withCrlf(text), 'utf8'));
}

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

// These change what a pathspec matches: with one set, the status and diff reads here would list nothing or another set.
const PATHSPEC_ENV_RE = /^GIT_(?:LITERAL|GLOB|NOGLOB|ICASE)_PATHSPECS$/i;

// git until `until`: past it a call throws, so the act asks.
const gitUntil = (until: number): GitIn => (cwd) => (argv) =>
{
    const left = until - Date.now();
    if (left <= 0) throw new Error('past the deadline');
    const prelude = require('./hook-prelude.mts') as Prelude;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !PATHSPEC_ENV_RE.test(key)));
    return execFileSync(...prelude.gitSafe(argv, { cwd, env, timeout: Math.min(left, GIT_TIMEOUT_MS), killSignal: 'SIGKILL', maxBuffer: DIFF_MAX_BYTES, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).toString();
};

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

// Whether the tracked files of one worktree kept their mode: a `chmod` is the user's as much as a line is.
function modesKept(tree: string, names: string[], gitIn: GitIn): boolean
{
    const rows = gitIn(tree)(['diff', '--raw', '--no-renames', '--no-ext-diff', 'HEAD', '--', ...names.map((name) => `:(top)${name}`)]).split('\n').filter(Boolean);
    return rows.length === names.length && rows.every((row) => { const [was, is] = row.slice(1).split(' '); return was === is; });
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
            if (lost.tracked) tracked.set(found.tree, [...tracked.get(found.tree) ?? [], path.relative(found.tree, real).replace(/\\/g, '/')]);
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
    return FILE_WRITE_TOOL_RE.test(String(payload.tool_name ?? '')) && !PATH_KEYS.some((key) => String(input[key] ?? '').split(/[\\/]/).includes('..'));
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
