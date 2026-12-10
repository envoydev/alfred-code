// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// PreToolUse gate: block a force-push or deletion of a protected branch (main / master /
// develop). It is a deterministic, catastrophic, irreversible event - so it is enforced by a
// hook with no prose copy to consult (the git preferences doc only prefers --force-with-lease), never left to
// prose the model can skip. Reads the tool-call JSON on stdin; a block goes through hook-prelude.mts askOrBlock - an
// ask, or a deny where nobody can answer - and exits 2 only on a Cursor deny or park, or with no prelude; exit 0 allows.
//
// Scope is deliberately narrow - it fires ~never in normal work. The command is read by shell-writes.mts's
// `gitText`, the one reader every git guard shares (2.1.6 seam review M3): a `git push` counts only as a COMMAND WORD
// (`echo "git push --force"` is text), past any wrapper (`timeout 60`, `env A=1`, `nohup`, `sudo`, `xargs`), a `git -C dir`
// or `-c k=v`, inside `if` / `for` bodies, `bash -c '...'`, a heredoc or here-string into a shell, `eval`, a script FILE a
// shell runs and an alias git expands (`alias.pf = push --force`), each from the directory a leading `cd` moved it to.
// It blocks a `git push` that would irreversibly rewrite or remove main / master / develop:
//   - a force: -f / --force / --force-with-lease / --force-if-includes, a
//     '+'-prefixed refspec, --mirror (incl. --mirror=<value>), or a forced --all;
//   - a deletion: a `:branch` (empty-source) refspec, or --delete / -d;
//   - named explicitly (refspec, normalized past any refs/heads/ prefix and one
//     layer of surrounding quotes), or a bare force/delete while HEAD is on a
//     protected branch - HEAD as it stands when the push runs, after any `git switch` /
//     `git checkout` earlier in the command (audit 2026-10-30 HK-12);
//   - a bare push whose configured refspec (`-c remote.<r>.push=...`, or a `git config` earlier in
//     the command) forces or deletes one, or a `remote.<r>.mirror` so set; a forced `git send-pack`;
//     `gh api -X PATCH .../git/refs/heads/<protected> -F force=true` or `-X DELETE` on it; and
//     `gh repo sync --force` of a protected or the default branch (HK-15).
// A plain fast-forward push to main, or any force on a feature branch (prefer
// --force-with-lease), is left alone - blocking it would be a false-positive.
// Out of model (an honest mistake never writes these): a command word or refspec a substitution computes
// (`bash -c "$(echo ...)"`, `source <(...)`), a push over ssh or inside `docker exec`, and text past the scan budget;
// a refspec already in the repository's config (no git is spawned to read it) and a GraphQL `updateRef`.
import fs, { existsSync, realpathSync } from 'fs';
import { execFileSync } from 'child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./guard-protected-force-push.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type GitOptions = import('child_process').ExecFileSyncOptionsWithStringEncoding;
type GitCall = { at: number, argv: string[], sub: string, config: string[], dirs: unknown[], gh?: boolean };
type Cursor = { kind: string, unsure?: boolean, name?: string | undefined };
type HeadState = { name: string | null | undefined, unsure: boolean };
type SwitchTarget = { branch?: string | undefined, detached?: boolean, prev?: boolean, verify?: boolean };
interface GitRead
{
  failed?: string;
  parsed?: { cmds?: Array<{ words: Array<{ raw: string, s: number }> }> } | null;
  calls: GitCall[];
  orderOf: (a: number, b: number) => number;
  callDir: (call: { at: number, dirs: unknown[] }) => string;
  vars: { eventOf: (name: string, at: number) => { bound?: boolean, at: number, raw?: unknown } | null, literalOf: (name: string, at: number) => string | null };
}
interface ShellWrites
{
  gitText: (command: string, cwd: string) => GitRead;
  commandWords: (unused: null, parsed: unknown) => Array<{ name: string, argv: string[] }>;
}
type Payload = { cwd?: string, session_id?: unknown, agent_id?: unknown, tool_use_id?: unknown, hook_event_name?: string, tool_name?: string, tool_input?: { command?: unknown } };
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
// Every git this guard runs: fsmonitor off, no optional locks (hook-prelude.mts gitSafe, audit 2026-10-20 H2) - the same two
// inline when the prelude is absent, since a protective read must not skip git or run a repository's own program.
const gitSafe: (argv: string[], opts?: Partial<GitOptions>) => [string, string[], GitOptions] = (() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe as (argv: string[], opts?: Partial<GitOptions>) => [string, string[], GitOptions]; } catch { return (argv: string[], opts: Partial<GitOptions> = {}) => (['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } }] as unknown as [string, string[], GitOptions]); } })();

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
let envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
// R86: a repo never set up keeps this guard live but gets no block row (R54) - false fails open to logging.
let unsetRepo = false;
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    envOf = prelude.envOf;
    off = prelude.standDown('guard-protected-force-push');
    unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}

// The reader every git guard shares; never a second, weaker reader here - without it the command is asked about below
// (askUnread).
let shellWrites: ShellWrites | null = null;
try { shellWrites = require('./shell-writes.mts') as unknown as ShellWrites; } catch { /* askUnread, once the command is read */ }
// A missing shell-writes.mts (only on a broken install): this guard has no reader, so it reads the raw text alone. A
// command that can break something it cannot undo goes to the user's permission prompt with that harm named and an
// honest recommendation; every other command runs as before. Never a block, and never a prompt for a command that is
// safe: the guard is there to help the task along, not to stall it (the user's ruling, 2026-11-19, on the hooks
// audit's Q6 - a block stalled an auto-run and the repair, which runs through the shell).
function askUnread(command: string, judge: (command: string) => { why: string, advice: string } | null): never
{
    const harm = judge(command);
    if (!harm) process.exit(0);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
        permissionDecisionReason: `${harm.why}. ${harm.advice} (shell-writes.mts is missing beside ${(require('path') as typeof import('path')).basename(ENTRY_FILE)}, so this guard read the text only; /alfred-code:update repairs the install.)` } }));
    process.exit(0);
}
// One command's words per segment, read off the raw text: a split on && || ; & | and newlines, quotes dropped from a
// word. Only the words of one segment are judged together, so `rm -rf dist && cd ..` is no recursive delete of `..`. A
// script typed for another shell (`bash -c '...'`, `eval '...'`) is unwrapped first and judged by its own words.
const CARRIER = /(?:^|[\s;&|(])(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?(?:\s+-[a-zA-Z]+)*?\s+-(?:[a-zA-Z]*c|command)\s+|(?:^|[\s;&|(])eval\s+/g;
const segmentsOf = (c: unknown): string[][] => String(c).replace(CARRIER, ';').split(/&&|\|\||[;&|\n]/).map((s) => s.trim().split(/\s+/).filter(Boolean)
    .map((w) => w.replace(/^['"]+|['"]+$/g, ''))).filter((w) => w.length);
// The verb after `git` (or `sudo git`), past git's own options; -C and -c take a value.
const gitVerb = (w: string[]): { verb: string | undefined, rest: string[] } | null =>
{
    let i = w[0] === 'sudo' ? 1 : 0;
    if (!/^git(?:\.exe)?$/.test(w[i] || '')) return null;
    for (i++; i < w.length && (w[i] as string).startsWith('-'); i += /^-[Cc]$/.test(w[i] as string) ? 2 : 1);
    return i < w.length ? { verb: w[i], rest: w.slice(i + 1) } : null;
};
const PUSH_HARM = (c: unknown): { why: string, advice: string } | null =>
{
    for (const w of segmentsOf(c))
    {
        const g = gitVerb(w);
        if (!g || g.verb !== 'push') continue;
        const opts = g.rest.filter((a) => a.startsWith('-'));
        const pos = g.rest.filter((a) => !a.startsWith('-'));
        const refs = pos.slice(1);
        const forced = opts.some((a) => /^--(?:force(?:-with-lease|-if-includes)?(?:=.*)?|mirror|delete)$/.test(a) || /^-[a-zA-Z]*[fd][a-zA-Z]*$/.test(a))
            || refs.some((r) => /^[+:]/.test(r));
        if (!forced) continue;
        const dsts = refs.map((r) => (r.replace(/^\+/, '').split(':').pop() as string).replace(/^refs\/heads\//, ''));
        if (opts.includes('--mirror') || dsts.some((d) => PROTECTED.includes(d)))
            return { why: `This force-pushes or deletes a shared branch (${PROTECTED.join(', ')}), rewriting history others build on`, advice: 'Recommended: deny, unless you meant to rewrite it.' };
        if (!dsts.length)
            return { why: 'This force-pushes the current branch, and without the helper this guard cannot see which branch that is', advice: `Recommended: approve if the current branch is not ${PROTECTED.join(', ')}, else deny.` };
    }
    return null;
};

const PROTECTED = ['main', 'master', 'develop'];
const FORCE_FLAG = /^(?:-f|--force|--force-with-lease|--force-if-includes)(?:=\S*)?$/;

// Strip one layer of surrounding quotes (same shape as the rm guard) so a quoted
// refspec - `git push origin "main" --force` - normalizes to the bare token.
function unquote(tok: string): string
{
    const t = tok.trim();
    if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'"))))
    {
        return t.slice(1, -1);
    }

    return t;
}

// Branch name from a ref/refspec destination, normalized for the protected check:
// unquote, then drop a leading '+' (force marker) and any 'refs/heads/' prefix.
function normalizeBranch(ref: string): string
{
    return unquote(ref).replace(/^\+/, '').replace(/^refs\/heads\//, '');
}

// Destination side of a refspec: '+src:dst' / 'src:dst' -> 'dst'; 'dst' -> 'dst'.
function refDestination(token: string): string
{
    const ref = unquote(token).replace(/^\+/, '');
    const colon = ref.indexOf(':');

    return colon === -1 ? ref : ref.slice(colon + 1);
}

// Source side of a refspec; '' for a deletion refspec like ':main'.
function refSource(token: string): string
{
    const ref = unquote(token).replace(/^\+/, '');
    const colon = ref.indexOf(':');

    return colon === -1 ? ref : ref.slice(0, colon);
}

// A "bare" push has no explicit refspec - at most the remote (e.g. `git push`,
// `git push origin`, `git push --force`). Such a push targets the current branch.
function isBarePush(tokensAfterPush: string[]): boolean
{
    const refs = tokensAfterPush.filter(t => !t.startsWith('-'));

    return refs.length <= 1; // 0 = `git push`, 1 = the remote name only
}

function readCurrentBranch(cwd: string): string | null
{
    try
    {
        // git's stderr stays out of the hook's: on an unborn repo it printed `fatal: ambiguous argument 'HEAD'` (audit 2026-10-08).
        return execFileSync(...gitSafe(['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
    }
    catch
    {
        return null; // not a repo / detached / git missing -> caller fails open
    }
}

// The remote's DEFAULT branch is protected too (audit 2026-10-20, the hooks track's minor list: a repository whose
// default is `trunk` or `production` had it force-pushed unguarded). Read from the remote-tracking HEAD git keeps
// (`refs/remotes/<remote>/HEAD`, set by clone or `git remote set-head`), no network; asked only of a force or a delete.
function readRemoteDefault(cwd: string, remote?: string): string | null | undefined
{
    try
    {
        const ref = execFileSync(...gitSafe(['-C', cwd, 'symbolic-ref', '--quiet', `refs/remotes/${remote || 'origin'}/HEAD`], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
        const m = /^refs\/remotes\/[^/]+\/(.+)$/.exec(ref);
        return m ? m[1] : null;
    }
    catch
    {
        return null;
    }
}

// A branch held in a variable (review 16: `b=main; git push -f origin "$b"` passed): the binding that runs last before the
// use, when it is a LITERAL, is read as its value; one that asks git for the branch checked out, as the branch checked out
// where it was assigned (review 17, 4: a `git checkout "$BR"` back to it reads no branch). Anything else - a loop or `read`
// name, a value any other substitution computes, a binding that runs after the use (review 19, F3: a carried checkout read
// back to a later one) - stays unread and passes, as in 3.8.0: reviews 17-19 each found new false blocks in reading loop
// words, so a loop over branches is a stated ceiling. Each variable in the word is read (`$B:$B`).
const CURRENT_CMD = String.raw`\s*git\s+(?:branch\s+--show-current|rev-parse\s+--abbrev-ref\s+HEAD|symbolic-ref\s+(?:--short\s+)?HEAD)(?:\s+2>(?:&1|\s*/dev/null))?\s*`;
const CURRENT_BRANCH = new RegExp(`^"?(?:\\$\\(${CURRENT_CMD}\\)|\`${CURRENT_CMD}\`)"?$`);
// ... and the same substitution written into the push itself (`git push -f origin "$(git branch --show-current)"` on main
// passed - a side note to review 16): HEAD as the push runs
const CURRENT_SUB = new RegExp(`\\$\\(${CURRENT_CMD}\\)|\`${CURRENT_CMD}\``, 'g');
// The branch checked out where the SHELL stands at `at` - a substitution runs there, never in a push's `-C` checkout
// (review 20, F2: `BR=$(git branch --show-current) && cd ../other && git push -f origin "$BR"` read the other checkout).
// Past a checkout the replay cannot read it is unknown, as in 3.8.0 (review 21, F1: `for b in feat-a feat-b; do git
// checkout "$b" && git push --force-with-lease origin "$(git branch --show-current)"; done` on main read main).
function shellHeadAt(read: GitRead, at: number): string | null
{
    const here = { at, dirs: [] };
    const st = headStateAt(read, here, read.callDir(here));
    return st && !st.unsure && st.name && !st.name.includes('$') ? st.name : null;
}
function heldValues(read: GitRead, call: { at: number }, name: string): string[] | null
{
    const ev = read.vars.eventOf(name, call.at);
    if (!ev || ev.bound || read.orderOf(ev.at, call.at) >= 0)
    {
        return null;
    }
    const lit = read.vars.literalOf(name, call.at);
    if (lit !== null)
    {
        return [lit];
    }
    if (!CURRENT_BRANCH.test(String(ev.raw)))
    {
        return null;
    }
    const head = shellHeadAt(read, ev.at);
    return head ? [head] : null;
}
function heldRefs(read: GitRead, call: { at: number }, dir: string): (raw: unknown) => string[]
{
    const held: Map<string, string[] | null> = new Map();
    const valuesOf = (name: string) =>
    {
        if (!held.has(name))
        {
            held.set(name, heldValues(read, call, name));
        }
        return held.get(name);
    };
    return (raw: unknown) =>
    {
        const word = String(raw).replace(CURRENT_SUB, (m) =>
        {
            const name = shellHeadAt(read, call.at);
            return name === null ? m : checkoutOf(read.callDir({ at: call.at, dirs: [] })) === checkoutOf(dir) ? 'HEAD' : name;
        });
        const vs = read.vars ? [...word.matchAll(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g)] : [];
        if (!vs.length)
        {
            return [word];
        }
        let outs = [''];
        let last = 0;
        for (const v of vs)
        {
            const vals = valuesOf(((v[1] || v[2]) as string));
            const opts = vals && vals.length ? vals : [v[0]];
            const next: string[] = [];
            for (const o of outs)
            {
                for (const x of opts)
                {
                    if (next.length < 64)
                    {
                        next.push(o + word.slice(last, v.index) + x);
                    }
                }
            }
            outs = next;
            last = v.index + v[0].length;
        }
        outs = outs.map(o => o + word.slice(last));
        return outs.includes(word) ? outs : [word, ...outs];
    };
}

// The push's words with each option's VALUE dropped: `-o ci.skip` read `ci.skip` as a refspec, so `git push -f -o
// ci.skip origin` on main was no bare push and passed (audit 2026-10-08). A value attached with `=` is one word already.
const VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
function pushWords(argv: string[]): string[]
{
    const out: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        if (VALUE_OPTIONS.has(argv[i] as string))
        {
            i++;
            continue;
        }
        out.push(argv[i] as string);
    }

    return out;
}

// ---- the branch HEAD names when the push runs (audit 2026-10-30 HK-12) ----------------------------------------------
// HEAD was read before the command ran, so on `feature` a `git switch main && git push --force` (or `git checkout main;
// git push -f origin HEAD`) named the feature branch and passed. Each `git switch` / `git checkout` that runs before the
// push in the same checkout moves it: the push names the last branch switched to. A path checkout moves nothing (`git
// checkout main -- a.txt`, `git checkout main a.txt`), nor does a word naming no branch, local or remote-tracking
// (`git checkout src/x.ts`) - a protected name is taken as the branch without asking git.
const SWITCH_NEW = /^(?:-[cCbB]|--create|--force-create|--orphan)$/;
function switchTarget(call: GitCall): SwitchTarget | null
{
    const a = call.argv;
    const before: string[] = [];
    const after: string[] = [];
    let dashes = false;
    let track = false;
    for (let i = 0; i < a.length; i++)
    {
        const w = (a[i] as string);
        if (dashes)
        {
            after.push(w);
            continue;
        }
        if (w === '--')
        {
            dashes = true;
            continue;
        }
        if (SWITCH_NEW.test(w))
        {
            return a[i + 1] !== undefined ? { branch: a[i + 1] } : null;
        }
        const attached = /^(?:-[cCbB](.+)|--(?:create|force-create|orphan)=(.+))$/.exec(w);
        if (attached)
        {
            return { branch: attached[1] || attached[2] };
        }
        if (w === '--detach' || (call.sub === 'switch' && w === '-d'))
        {
            return { detached: true };
        }
        if (w === '-t' || w === '--track' || w.startsWith('--track='))
        {
            track = true;
            continue;
        }
        if (w !== '-' && w.startsWith('-'))
        {
            continue;
        }
        before.push(w);
    }
    if (call.sub === 'switch')
    {
        return before[0] === '-' ? { prev: true } : before.length ? { branch: before[0] } : null;
    }
    // checkout: paths after `--`, or a tree-ish and paths, restore files and switch nothing
    if (after.length || before.length !== 1)
    {
        return null;
    }
    if (before[0] === '-')
    {
        return { prev: true };
    }
    // `git checkout -t origin/main` creates and switches to the local `main`
    return track && (before[0] as string).includes('/') ? { branch: (before[0] as string).replace(/^[^/]+\//, '') } : { branch: before[0], verify: true };
}

// A word git would check out as a branch: a local one, or a remote-tracking one it would create the local branch from.
// A git that cannot answer reads as no branch, so the push keeps the branch it had - the stricter reading.
function readNamesBranch(cwd: string, name: string): boolean
{
    try
    {
        return execFileSync(...gitSafe(['-C', cwd, 'for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/${name}`, `refs/remotes/*/${name}`],
            { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })).trim() !== '';
    }
    catch
    {
        return false;
    }
}

function readPreviousBranch(cwd: string): string | null
{
    try
    {
        return execFileSync(...gitSafe(['-C', cwd, 'rev-parse', '--abbrev-ref', '@{-1}'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })).trim() || null;
    }
    catch
    {
        return null;
    }
}

// One HEAD per checkout: the nearest folder holding `.git` (a linked worktree's `.git` file is its own checkout).
function checkoutOf(dir: string): string
{
    let d = dir;
    for (let i = 0; i < 64; i++)
    {
        if (fs.existsSync(path.join(d, '.git')))
        {
            return d;
        }
        const up = path.dirname(d);
        if (up === d)
        {
            break;
        }
        d = up;
    }

    return dir;
}

// The branch HEAD names when `push` runs in `dir`: every switch before it in that checkout replayed in run order, once
// per point (review 19, F3: a switch to a held branch asks where HEAD was when it was bound, so eighteen `BR=$(git branch
// --show-current); ... git checkout "$BR"` rounds took 15s). A point asked while it is being replayed names no branch.
const HEAD_AT: WeakMap<GitRead, Map<string, HeadState | null>> = new WeakMap();
function headAt(read: GitRead, push: { at: number }, dir: string): string | null | undefined
{
    const st = headStateAt(read, push, dir);
    return st ? st.name : null;
}
function headStateAt(read: GitRead, push: { at: number }, dir: string): HeadState | null
{
    let memo = HEAD_AT.get(read);
    if (!memo)
    {
        HEAD_AT.set(read, (memo = new Map()));
    }
    const key = `${checkoutOf(dir)}\0${push.at}`;
    if (!memo.has(key))
    {
        memo.set(key, null);
        memo.set(key, replayHead(read, push, dir));
    }
    return (memo.get(key) as HeadState | null);
}
// The calls in run order: a carried script's sit after the whole command in the text, but run where its carrier
// stands (review 20, F1: `./scripts/sync-main.sh && git checkout main && git push -f` replayed the script's checkout back
// to the feature branch last, and passed)
const RUN_ORDER: WeakMap<GitRead, GitCall[]> = new WeakMap();
// ... with each `gh pr checkout`, a switch no git call names (review 21, F1)
function callsInRunOrder(read: GitRead): GitCall[]
{
    if (!RUN_ORDER.has(read))
    {
        const gh: GitCall[] = [];
        for (const k of (read.parsed && read.parsed.cmds) || [])
        {
            const w = k.words.map(x => x.raw);
            const pr = w.indexOf('pr');
            if (pr > 0 && /(?:^|[\\/])gh(?:\.exe)?$/i.test(w[0] as string) && /^(?:checkout|co)$/.test(w[pr + 1] || ''))
            {
                gh.push((({ at: (k.words[0] as { s: number }).s, dirs: [], gh: true }) as unknown as GitCall));
            }
        }
        RUN_ORDER.set(read, read.calls.concat(gh).sort((x, y) => read.orderOf(x.at, y.at)));
    }
    return (RUN_ORDER.get(read) as GitCall[]);
}
function replayHead(read: GitRead, push: { at: number }, dir: string): HeadState
{
    const key = checkoutOf(dir);
    let cur: Cursor = { kind: 'current' };
    let prev: Cursor = { kind: 'previous' };
    for (const c of callsInRunOrder(read))
    {
        if ((!c.gh && c.sub !== 'switch' && c.sub !== 'checkout') || read.orderOf(c.at, push.at) >= 0)
        {
            continue;
        }
        if (c.gh)
        {
            cur = checkoutOf(read.callDir(c)) === key ? { ...cur, unsure: true } : cur;
            continue;
        }
        const cDir = read.callDir(c);
        if (checkoutOf(cDir) !== key)
        {
            continue;
        }
        let t = switchTarget(c);
        if (!t)
        {
            continue;
        }
        if (t.prev)
        {
            [cur, prev] = [prev, cur];
            continue;
        }
        if (t.branch && t.branch.includes('$'))
        {
            // a target held in a variable is read as a pushed one is (review 18, F2: `git checkout "$BR"` back to the branch
            // a current-branch binding held stayed on main); one it cannot read still leaves for a branch, and a checkout of
            // it is skipped, both as before (review 19, F2: `git checkout -b "feature/${TICKET}"` stayed on main)
            const vals = heldRefs(read, c, cDir)(unquote(t.branch)).filter(v => !v.includes('$'));
            if (vals.length)
            {
                t = { ...t, branch: vals[0] };
            }
            else if (t.verify)
            {
                cur = { ...cur, unsure: true };
                continue;
            }
        }
        if (t.verify && !PROTECTED.includes(t.branch as string) && !namesBranch(cDir, (t.branch as string)))
        {
            continue; // a path or a commit, not a branch
        }
        prev = cur;
        cur = t.detached ? { kind: 'detached' } : { kind: 'branch', name: t.branch };
    }
    const name = cur.kind === 'current' ? currentBranch(dir) : cur.kind === 'previous' ? previousBranch(dir) : cur.kind === 'branch' ? cur.name : null;
    return { name, unsure: !!cur.unsure };
}

// ---- refspecs from config (audit 2026-10-30 HK-15) --------------------------------------------------------------
// A push with no refspec takes `remote.<name>.push` (and `remote.<name>.mirror`) from config, so `git -c
// remote.origin.push=+HEAD:main push` and `git config remote.origin.push +HEAD:refs/heads/main && git push` forced main
// and passed. Read: the push's own `-c`, and a `git config` that sets one earlier in the same command. The config
// already on disk is not read (no git spawned per push) - a stated ceiling.
const CONFIG_VALUE_OPTIONS = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment', '--value']);
const CONFIG_READ_FLAGS = /^(?:--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool|--unset|--unset-all|-l|--list|--remove-section|--rename-section|-e|--edit)$/;
const CONFIG_READ_SUBS = new Set(['get', 'list', 'unset', 'remove-section', 'rename-section', 'edit', 'rename', 'remove']);
function configSet(argv: string[]): string | null
{
    const pos: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const w = (argv[i] as string);
        if (CONFIG_VALUE_OPTIONS.has(w))
        {
            i++;
            continue;
        }
        if (CONFIG_READ_FLAGS.test(w))
        {
            return null;
        }
        if (w.startsWith('-'))
        {
            continue;
        }
        pos.push(w);
    }
    if (CONFIG_READ_SUBS.has(pos[0] as string))
    {
        return null;
    }
    if (pos[0] === 'set')
    {
        pos.shift();
    }

    return pos.length >= 2 ? `${pos[0]}=${pos[1]}` : null;
}
function configuredFor(read: GitRead, push: { at: number, config: string[] }): Array<{ remote: string, key: string, value: string }>
{
    const out: Array<{ remote: string, key: string, value: string }> = [];
    const take = (kv: string | null | undefined) =>
    {
        const m = /^remote\.(.+)\.(push|mirror)=([\s\S]*)$/i.exec(kv || '');
        if (m)
        {
            out.push({ remote: (m[1] as string), key: (m[2] as string).toLowerCase(), value: (m[3] as string).trim() });
        }
    };
    for (const c of read.calls)
    {
        if (c.sub === 'config' && read.orderOf(c.at, push.at) < 0)
        {
            take(configSet(c.argv));
        }
    }
    for (const kv of push.config)
    {
        take(kv);
    }

    return out;
}

// ---- the same act through gh (audit 2026-10-30 HK-15) -----------------------------------------------------------
// `gh api -X PATCH repos/o/r/git/refs/heads/main -F force=true` force-moves the branch on the server, `-X DELETE` on it
// deletes it, and `gh repo sync --force` hard-resets a branch (the default one when no `--branch` is given).
const GH_API_VALUE = new Set(['-H', '--header', '--input', '-q', '--jq', '-t', '--template', '--hostname', '-p', '--preview', '--cache']);
function ghApiForce(argv: string[]): boolean
{
    let method = '';
    let endpoint: string | null = null;
    const fields: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const w = (argv[i] as string);
        let m;
        if (w === '-X' || w === '--method')
        {
            method = argv[++i] || '';
            continue;
        }
        if ((m = /^(?:-X|--method=)(.+)$/.exec(w)))
        {
            method = (m[1] as string);
            continue;
        }
        if (w === '-F' || w === '-f' || w === '--field' || w === '--raw-field')
        {
            fields.push(argv[++i] || '');
            continue;
        }
        if ((m = /^(?:-[Ff]|--field=|--raw-field=)(.+)$/.exec(w)))
        {
            fields.push(m[1] as string);
            continue;
        }
        if (GH_API_VALUE.has(w))
        {
            i++;
            continue;
        }
        if (w.startsWith('-'))
        {
            continue;
        }
        if (endpoint === null)
        {
            endpoint = w;
        }
    }
    const ref = endpoint && /(?:^|\/)repos\/[^/]+\/[^/]+\/git\/refs\/heads\/([^?]+?)\/?(?:\?.*)?$/.exec(endpoint);
    let branch = ref ? (ref[1] as string) : '';
    try
    {
        branch = decodeURIComponent(branch);
    }
    catch { /* a malformed escape is read as written */ }
    if (!PROTECTED.includes(branch))
    {
        return false;
    }
    const verb = method.toUpperCase();

    return verb === 'DELETE' || (verb === 'PATCH' && fields.some(f => /^force=true$/i.test(f)));
}
function ghRepoSyncForce(argv: string[]): boolean
{
    let force = false;
    let branch: string | null = null;
    for (let i = 0; i < argv.length; i++)
    {
        const w = (argv[i] as string);
        let m;
        if (w === '--force')
        {
            force = true;
        }
        else if (w === '-b' || w === '--branch')
        {
            branch = argv[++i] || '';
        }
        else if ((m = /^(?:--branch=|-b)(.+)$/.exec(w)))
        {
            branch = (m[1] as string);
        }
        else if (w === '-s' || w === '--source')
        {
            i++;
        }
    }

    return force && (branch === null || PROTECTED.includes(branch));
}
function ghForce(read: GitRead): string | null
{
    if (!shellWrites) return null;
    for (const c of shellWrites.commandWords(null, read.parsed))
    {
        if (!/^gh(?:\.exe)?$/i.test(c.name))
        {
            continue;
        }
        if (c.argv[0] === 'api' && ghApiForce(c.argv.slice(1)))
        {
            return 'gh-api';
        }
        if (c.argv[0] === 'repo' && c.argv[1] === 'sync' && ghRepoSyncForce(c.argv.slice(2)))
        {
            return 'gh-repo-sync';
        }
    }

    return null;
}

// Block a push that would force-update, delete, or mirror a protected branch. Returns the route that fired (the block
// row's branch), or null.
function isProtectedForcePush(command: string, cwd: string): string | null
{
    if (!shellWrites) return null;
    const read = shellWrites.gitText(command, cwd);
    // A reader that failed (an exception, not text it chose to leave) on a command naming a push: judged as the push
    // (review 15, 7) - unread text in general stays out of this guard's model, as the header says
    if (read.failed && /\b(?:push|send-pack)\b/.test(command))
    {
        return 'unread';
    }
    const viaGh = read.parsed ? ghForce(read) : null;
    if (viaGh)
    {
        return viaGh;
    }
    for (const call of read.calls)
    {
        const sendPack = call.sub === 'send-pack';
        if (call.sub !== 'push' && !sendPack)
        {
            continue;
        }
        const gitCwd = read.callDir(call);
        // a variable is read past the remote only: a loop over remotes keeps a bare force bare (review 17, 1)
        const words = pushWords(call.argv);
        const ri = words.findIndex(t => !t.startsWith('-'));
        const after = ri < 0 ? words : words.slice(0, ri + 1).concat(words.slice(ri + 1).flatMap(heldRefs(read, call, gitCwd)));
        // HEAD and @ name the branch checked out where git runs when the push runs - `git push -f origin HEAD` on main
        // is the bare force spelled out, and read literally it named no protected branch and passed.
        let head: string | null | undefined;
        const branchOf = (ref: string) => (ref === 'HEAD' || ref === '@' ? (head === undefined ? (head = headAt(read, call, gitCwd)) : head) : ref);
        // The first non-option word names the remote; the default branch is read once per call, and only when asked.
        const remoteGiven = after.find(t => !t.startsWith('-'));
        const remote = remoteGiven || 'origin';
        let dflt: string | null | undefined;
        const isProtected = (name: string | null | undefined, risky: boolean) => PROTECTED.includes(name as string)
            || (risky && !!name && name === (dflt === undefined ? (dflt = remoteDefault(gitCwd, unquote(remote))) : dflt));

        // FORCE_FLAG catches -f / --force / --force-with-lease / --force-if-includes as whole tokens;
        // also catch clustered short flags (-fu, -uf, -fv): single-dash token containing f.
        const hasForceFlag = after.some(t => FORCE_FLAG.test(t))
            || after.some(t => /^-[A-Za-z]*f[A-Za-z]*$/.test(t) && !t.startsWith('--'));
        // ... and -d inside a cluster (`-ud origin main` deleted main - audit 2026-10-08).
        const hasDeleteFlag = after.includes('--delete') || after.some(t => /^-[A-Za-z]*d[A-Za-z]*$/.test(t) && !t.startsWith('--'));

        // --mirror / --mirror=<value> (and a forced --all) rewrite/prune every remote ref,
        // protected ones included, without naming them - always catastrophic on a shared remote.
        if (after.some(t => t === '--mirror' || t.startsWith('--mirror='))
            || (after.includes('--all') && hasForceFlag))
        {
            return 'mirror-or-all';
        }
        // a forced send-pack naming no ref updates every head both sides hold - main among them
        if (sendPack && hasForceFlag && isBarePush(after))
        {
            return 'send-pack';
        }

        // A wildcard destination (`'refs/heads/*:refs/heads/*'`) names every branch, protected ones included: forced, or
        // under --prune (which deletes every remote branch the source side lacks), it is the --all case spelled as a
        // refspec, and it passed (audit 2026-10-08).
        const prune = after.some(t => t === '--prune');
        const wildRisky = (t: string) => refDestination(t).includes('*') && (unquote(t).startsWith('+') || hasForceFlag || prune);
        if (after.some(t => !t.startsWith('-') && wildRisky(t)))
        {
            return 'wildcard';
        }

        // A push naming no refspec takes the remote's configured one: set by this call's `-c` or an earlier `git config`.
        if (!sendPack)
        {
            const conf = configuredFor(read, call).filter(e => !remoteGiven || e.remote === unquote(remoteGiven));
            if (conf.some(e => e.key === 'mirror' && /^(?:true|yes|on|1)$/i.test(e.value)))
            {
                return 'config-refspec';
            }
            if (isBarePush(after))
            {
                for (const e of conf)
                {
                    if (e.key !== 'push' || !e.value)
                    {
                        continue;
                    }
                    const forced = e.value.startsWith('+') || hasForceFlag || hasDeleteFlag || refSource(e.value) === '';
                    if (wildRisky(e.value) || (forced && isProtected(branchOf(normalizeBranch(refDestination(e.value))), true)))
                    {
                        return 'config-refspec';
                    }
                }
            }
        }

        // Explicit refspec whose destination is a protected branch, when the op is a
        // force ('+' prefix or a force flag) or a delete (--delete/-d, or ':dst').
        // Unquote first so a quoted token - `"main"` or `"+main"` - is read correctly.
        const risky = (t: string) => unquote(t).startsWith('+') || hasForceFlag || hasDeleteFlag || refSource(t) === '';
        const targets = after.filter(t => !t.startsWith('-') && isProtected(branchOf(normalizeBranch(refDestination(t))), t !== remote && risky(t)));
        for (const t of targets)
        {
            const u = unquote(t);
            if (u.startsWith('+') || hasForceFlag || hasDeleteFlag || refSource(t) === '')
            {
                return 'refspec';
            }
        }

        // Bare push targets HEAD's branch - block a force or delete of a protected one. The flags are read first, so an
        // ordinary push spawns no git.
        if ((hasForceFlag || hasDeleteFlag) && isBarePush(after) && isProtected(branchOf('HEAD'), true))
        {
            return 'bare';
        }
    }

    return null;
}

function main()
{
    let payload: Payload;
    try
    {
        payload = JSON.parse(fs.readFileSync(0, 'utf8'));
    }
    catch
    {
        process.exit(0); // can't parse hook input -> don't block on a harness malfunction
    }
    if (!payload || typeof payload !== 'object')
    {
        process.exit(0); // a JSON scalar/null - nothing to judge
    }

    // --- block telemetry (shared by every guard hook; keep the copies identical) ------------
    // A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
    // FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
    // the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
    // nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
    // scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
    // telemetry never changes the verdict and never throws.
    (() => {
        let last = '';
        const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: unknown, ...rest: unknown[]) => boolean;
        process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
        const exit: typeof process.exit = process.exit.bind(process);
        process.exit = ((code?: number | string | null) =>
        {
            if ((code === 2 || global.BLOCK_VERDICT) && !unsetRepo)
            {
                try
                {
                    const path = require('path') as typeof import('path');
                    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
                    // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
                    fs.mkdirSync(dir, { recursive: true });
                    fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
                        ts: new Date().toISOString(),
                        hook: path.basename(ENTRY_FILE),
                        event: payload.hook_event_name || payload.tool_name || '',
                        tool: payload.tool_name || '',
                        // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
                        // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
                        agent: payload.agent_id || null,
                        tool_use_id: payload.tool_use_id || null,
                        reason: (global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0]?.slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).verdictFields(); } catch { return {}; } })(),
                    }) + '\n');
                }
                catch { /* telemetry is never allowed to break the gate */ }
            }
            exit(code);
        });
    })();

    const command = String(payload?.tool_input?.command ?? '');
    if (!shellWrites) askUnread(command, PUSH_HARM);
    const cwd = payload?.cwd ?? process.cwd();
    const route = isProtectedForcePush(command, cwd);
    if (!route)
    {
        process.exit(0);
    }
    global.BLOCK_DETAIL = { branch: route };

    blockCall(payload, 'critical',
        'Blocked: rewriting or deleting a shared branch (main/master/develop, or the remote\'s default branch) is forbidden - a house rule enforced here, no prose copy to consult - ' +
        'no force-push, branch deletion, or --mirror. Push to a feature branch and open a PR; ' +
        'use --force-with-lease only on your own feature branch. If the user wants this push, it is theirs to run: ' +
        'give them the exact command to type themselves (a `!` prefix runs it in this session), never a way around this guard.\n');
}

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: unknown) {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-protected-force-push', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

// Every git these helpers run is asked once per directory and name in a run (review 18, F3: each push replayed every
// earlier checkout and spawned a git for each - 8.5 s for 40 chained branch pushes)
const askedOnce = <Args extends unknown[], Result>(fn: (...args: Args) => Result): ((...args: Args) => Result) =>
{
    const seen = new Map<string, { value: Result }>();
    return (...args) =>
    {
        const key = args.map(String).join('\0');
        let hit = seen.get(key);
        if (!hit)
        {
            hit = { value: fn(...args) };
            seen.set(key, hit);
        }
        return hit.value;
    };
};
const namesBranch = askedOnce(readNamesBranch);
const currentBranch = askedOnce(readCurrentBranch);
const previousBranch = askedOnce(readPreviousBranch);
const remoteDefault = askedOnce(readRemoteDefault);

// main starts after the thin entry has set module.exports. runGuard (shell-guards-command.mts) imports this module afresh per call and
// awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process whose main threw did, with exit code 1.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
