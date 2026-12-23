// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// PreToolUse gate: block a recursive `rm` of a catastrophic, unrecoverable target.
// The filesystem has no reflog, so this is the rm analog of the protected-branch
// force-push guard (guard-protected-force-push.js) - a deterministic, catastrophic,
// irreversible event enforced by a hook, not left to prose. Reads the tool-call
// JSON on stdin; exit 2 blocks (stderr fed back to the model), exit 0 allows.
//
// Scope is deliberately narrow - it fires ~never in normal work. A recursive rm
// (-r / -R / --recursive, with or without -f) is blocked when a target is:
//   - the filesystem root:   /   /.   or   /*
//   - the home directory:    ~   ~/   ~/*   $HOME   ${HOME}   $HOME/*   (quoted too,
//     including a quoted prefix with the glob outside: "$HOME"/* )
//   - the current dir itself:  *   ./*   .   ./   $PWD   ${PWD}   $PWD/*   (`rm -rf .`
//     / `rm -rf $PWD` wipes the cwd's contents)
//   - the parent dir:  ..   ../   ../*   (wipes the cwd and every sibling beside it - the same
//     unrecoverable class as '.', and `./..` was already caught while a bare `..` walked past)
// '..' and '.' segments are collapsed first, so a path that resolves to root (`/home/../`)
// or to the cwd (`./.`, `././`) is caught despite the literal text never being `/` or `.`. A recursive rm is
// also blocked when it names MULTIPLE single-segment absolute paths (`/usr /lib /etc
// /var`) - the multi-arg system wipe each dir dodges individually.
// An ordinary `rm -rf bin obj node_modules .playwright` is left alone - blocking it
// would be a false positive. Non-recursive rm, and rm of any single specific path, pass.
// The PowerShell spellings count the same (Remove-Item / ri / del / erase / rd / rmdir with -Recurse),
// and so do the Windows roots: a drive (C:\, C:/), its Git Bash / Cygwin / WSL mounts (/c, /cygdrive/c,
// /mnt/c) and $env:USERPROFILE / $env:HOME.
// A LITERAL `find <start> ... -delete` (or `-exec` / `-execdir` / `-ok` running rm) deletes what it walks,
// so its start points are judged by the same target set (2.1.5 M1: `find ~ -delete` passed while `rm -rf ~`
// was blocked). Only the `-o` / `,` alternative that holds the action is judged, and a filter test (`-name`, `-path`,
// `-mtime`, ...) narrows it only when it comes BEFORE the action in that alternative - find evaluates left to right,
// so `find ~ -delete -name x` deletes everything - with `-a` binding tighter than `-o` and a `\( ... \)` group
// judged the same way inside (it narrows when every one of its alternatives does). An unbalanced group, which
// find refuses to run, keeps the whole-expression rule. `-type`, the depth options, `-xdev` and `-prune` do not
// narrow. Ceiling: a filter under `!` (`! -name x`) is still read as narrowing, though it deletes all but x.
// A PowerShell `Get-ChildItem <target> | Remove-Item` with `-Recurse` on either side is judged by the same target
// set (the lister's path is the target, a `-Filter` / `-Include` / `-Exclude` narrows it).
// The command is read by shell-writes.mts's `gitText`, the one reader every git guard shares (2.1.6 seam review M3): a
// verb counts only as a COMMAND WORD, past a wrapper (`timeout 5`, `sudo`, `nohup`, `env A=1`), inside `if` / `for` bodies,
// `bash -c '...'`, a heredoc or here-string into a shell, `eval`, a script FILE a shell runs and a git alias, each from the
// directory a leading `cd` moved it to. Out of model (an honest mistake never writes these): a target a substitution
// computes (`bash -c "$(echo ...)"`, `source <(...)`), a delete over ssh or inside `docker exec`, `xargs rm` fed a listing,
// `find -exec sh -c ...` and text past the scan budget.
// The git half (main() below) reads EVERY git call in the command from its argv - flags anywhere, a
// tree-ish before the paths - and judges each by what it would destroy: the dirty paths a discard
// names, what `clean -n` of the same flags lists (ignored files included) and a stash entry. One block names
// every loss. Ceilings: a loss read past its 5s git timeout refuses with a retry, and a command with more
// destructive git calls than the scan budget's `gitJudged` reads the rest as one whole-tree discard. A reflog
// expire, a prune and a gc are not read (complexity stage 1 B6: 0 fires in 442 sessions).
import { execFileSync } from 'child_process';
import fs, { existsSync, realpathSync } from 'fs';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import type { Env, GitCall, GitRead, GitRun, Group, Harm, Loss, Payload, Plan } from './guard-catastrophic-rm-types.mts';
import { GIT_MAX_BUFFER, GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_MS, GIT_TIMEOUT_ROUTE, LOOPED_RE, LOSS_VERBS, discardConsented, gitOverflowed, gitPlan, gitSafe, gitTimedOut, readLoss, stashRead } from './guard-catastrophic-rm-loss.mts';
import { reader, shellWrites } from './guard-catastrophic-rm-base.mts';
import { commandOpening, isCatastrophicRm, parsedWipe, setAnchors, submoduleRoute, wipeTargetOf } from './guard-catastrophic-rm-target.mts';
import { runtimeWipe } from './guard-catastrophic-rm-runtime.mts';
export { gitTimedOut, gitOverflowed } from './guard-catastrophic-rm-loss.mts';

const ENTRY_FILE = fileURLToPath(new URL('./guard-catastrophic-rm.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
let envOf: (env: Env, suffix: string) => string | undefined = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
// R86: a repo never set up keeps this guard live but gets no block row (R54) - false fails open to logging.
let unsetRepo = false;
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    envOf = prelude.envOf;
    off = prelude.standDown('guard-catastrophic-rm');
    unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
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
        permissionDecisionReason: `${harm.why}. ${harm.advice} (shell-writes.mts is missing beside ${path.basename(ENTRY_FILE)}, so this guard read the text only; /alfred-code:update repairs the install.)` } }));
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
const RM_TARGETS = new Set(['/', '/*', '~', '~/', '~/*', '$HOME', '${HOME}', '$HOME/', '${HOME}/', '$HOME/*', '${HOME}/*',
    '.', './', './*', '..', '../', '../*', '*', '$PWD', '${PWD}', '$PWD/', '$PWD/*', '${PWD}/*']);
const PIPED_SCRIPT = /\|\s*(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?(?=\s*(?:$|[;&|)]|-[a-zA-Z]*s\b))/;
// git takes any prefix of `--force`.
const FORCED_RE = /^(?:-f+|--f(?:o(?:r(?:ce?)?)?)?)$/;
const RM_HARM = (c: unknown): Harm | null =>
{
    if (PIPED_SCRIPT.test(String(c)))
        return { why: 'This pipes a script into a shell, and what it runs cannot be seen here', advice: 'Recommended: approve only if you trust where the script comes from.' };
    for (const w of segmentsOf(c))
    {
        const at = w[0] === 'sudo' ? 1 : 0;
        const args = w.slice(at + 1);
        if (/^(?:rm|rmdir|del|rd|erase|remove-item|ri)$/i.test(w[at] || '')
            && args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(a) || /^(?:--recursive|-recurse|\/s)$/i.test(a))
            && args.some((a) => RM_TARGETS.has(a) || /^[A-Za-z]:\\?$/.test(a)))
            return { why: 'This recursively deletes the root, the home dir, the current or parent dir or everything in it, which cannot be undone', advice: 'Recommended: deny.' };
        const g = gitVerb(w);
        if (g && ((g.verb === 'clean' && g.rest.some((a) => /^-[a-zA-Z]*f/.test(a) || a === '--force'))
            || (g.verb === 'reset' && g.rest.includes('--hard'))
            || (g.verb === 'checkout' && (g.rest.includes('--') || g.rest.includes('.')))
            || (g.verb === 'restore' && !(g.rest.some((a) => a === '--staged' || a === '-S') && !g.rest.some((a) => a === '--worktree' || a === '-W')))
            || (g.verb === 'stash' && ['drop', 'clear'].includes(g.rest[0] as string))))
            return { why: 'This drops uncommitted changes or a stash for good', advice: 'Recommended: approve if git status and git stash list show nothing you want to keep, else deny.' };
        if (g && g.verb === 'worktree' && g.rest[0] === 'remove' && g.rest.some((a) => FORCED_RE.test(a)))
            return { why: 'This removes a worktree and any uncommitted work in it for good', advice: 'Recommended: approve if git status in that worktree shows nothing you want to keep, else deny.' };
    }
    return null;
};

// What the trees module would have judged, read from the command's own words alone: whether a recursive `rm` stands, and
// whether one of its words is a folder that holds a `.git` FILE, as a linked worktree does.
function rmOfTrees(read: GitRead, cwd: string): { recursive: boolean, holdsTree: boolean }
{
    const found = { recursive: false, holdsTree: false };
    for (const c of (read.parsed?.cmds ?? []).flatMap((cmd) => cmd.cands))
    {
        if (c.name !== 'rm' || !c.argv.some((w: string) => /^(?:--r[a-z]*$|-[a-zA-Z]*[rR])/.test(w))) continue;
        found.recursive = true;
        for (let i = 0; i < c.argv.length; i++)
        {
            const word = c.argv[i] as string;
            if (word.startsWith('-')) continue;
            const at = (c.args[i] as { s: number }).s;
            const written = String(read.vars?.expand(word, at) ?? word);
            const file = path.resolve(read.vars?.pwdAt(at) ?? cwd, written.replace(/^~(?=$|\/)/, () => os.homedir()), '.git');
            try { if (fs.lstatSync(file).isFile()) found.holdsTree = true; }
            catch { /* no `.git` there: no worktree */ }
        }
    }
    return found;
}

// A loss read that timed out refuses with a retry; any other failure was git's own answer and is no loss.
function refuseTimedOut(e: unknown, input: Payload): void
{
  if (gitTimedOut(e)) blockCall(input, 'route', GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_ROUTE);
}

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: string) {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-catastrophic-rm', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

function main()
{
    let payload;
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
        const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
        process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
        const exit: typeof process.exit = process.exit.bind(process);
        process.exit = (code) =>
        {
            if ((code === 2 || global.BLOCK_VERDICT) && !unsetRepo)
            {
                try
                {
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
        };
    })();

    const rawCommand = String(payload?.tool_input?.command ?? '');
    if (!shellWrites) askUnread(rawCommand, RM_HARM);

    // A marketplace removed with no --scope goes from EVERY settings scope, and the CLI uninstalls every plugin
    // installed from it, in every project on the machine (`claude plugin marketplace remove --help`: 'Omit to remove
    // it from every scope'). Measured 2026-10-06: a session asked to drop a retired key at user scope ran the bare
    // form and four plugins other projects used went with it. The scoped form passes; nothing is lost by naming it.
    // Read over the shared reader's text too, which joins every carried script (`bash -c '...'`), and the binary may be
    // spelled by its path (`/usr/local/bin/claude`) - both passed (audit 2026-10-08). Called once `read` exists, below.
    const marketplaceGate = (text: string) => {
        const bare = text.replace(/'[^'\n]*'/g, (m) => m.replace(/[^\n]/g, 'x')).replace(/"[^"\n]*"/g, (m) => m.replace(/[^\n]/g, 'x'));
        for (const seg of bare.split(/&&|\|\||[;|&\n]/))
        {
            const m = /(?:^|[\s(/\\])claude(?:\.exe|\.cmd)?\s+plugins?\s+marketplace\s+(?:remove|rm)\b(.*)$/.exec(seg);
            if (!m || /(?:^|\s)(?:--scope(?:=|\s)|-h\b|--help\b)/.test(m[1] as string)) continue;
            global.BLOCK_DETAIL = { branch: 'marketplace-remove-unscoped' };
            blockCall(payload, 'route', withWipe('BLOCKED: `claude plugin marketplace remove` with no --scope removes the marketplace from EVERY scope and '
                + 'uninstalls every plugin installed from it, in every project on this machine. Name the scope the declaration '
                + 'sits at - `--scope user`, `project` or `local` (`claude plugin marketplace list --json` shows it) - and run it '
                + 'once per scope the user asked for.\n'), 'run `claude plugin marketplace remove <name> --scope user|project|local`, with the one scope the user asked for');
        }
    };

    // Git destroys uncommitted work with no undo, and this guard had ZERO git coverage: 225 lines
    // with no occurrence of `git`, so a destructive `git checkout --` replayed exit 0 against every
    // guard in the stack. These verbs are the same class as a recursive rm - the working tree
    // is the only copy - and unlike a commit there is no reflog entry to recover from.
    // Gated on ACTUAL loss: a clean tree has nothing to destroy, so the command passes. That is the
    // same arithmetic the commit gate's trivial-diff exemption uses, and it keeps the guard silent
    // in the overwhelmingly common case of resetting an already-clean checkout.
    // The same class, one step further: a FORCED checkout or switch overwrites the tree on its way to
    // another branch, and `stash drop` / `stash clear` destroy a recovery point itself.
    // Each is judged by what it would actually destroy: the dirty paths, what a `clean -n` of the same
    // flags lists and the stash entries it names.
    // EVERY git call in the command is read, as git reads its argv (flags anywhere, a tree-ish before
    // the paths): judging only the first let `git reset --hard && git clean -fd` delete an untracked
    // file the reset keeps, and the positional regex this replaced let a dozen discard spellings by.
    //
    // The command is read once by the shared reader (`gitText`): a quoted span, a heredoc body and an `echo`'d
    // sentence are data, a script a shell runs is shell. PowerShell's backslash is a literal path separator and its escape
    // is the backtick, while the reader takes a backslash for an escape and a backtick for a substitution (`src\a.txt`
    // named no file and its discard passed): the text goes in with the two swapped, a translation and no second parser.
    const powershell = /powershell/i.test(String(payload.tool_name || ''));
    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
    const read = reader().gitText(powershell ? rawCommand.replace(/\\/g, '\\\\').replace(/`([\s\S])/g, '\\$1') : rawCommand, path.resolve(payload.cwd || root)) as GitRead;
    // The recursive-delete verdict of the same command as the block text, or null. The prompt is the user's basis for a Yes,
    // so a lesser harm (a one-file discard, a marketplace removal) never speaks alone for a command that also deletes
    // a catastrophic target (final review 2026-11-26): that sentence goes first and the others follow as 'And ...'.
    const wipeReason = (): { detail: { branch: string } | undefined, text: string } | null =>
    {
        setAnchors(payload);
        const segmentWipe = isCatastrophicRm(reader().blankHeredocs(powershell ? rawCommand.replace(/\\/g, '/') : read.command), powershell);
        // the parsed operands (HK-08..HK-10; never a PowerShell text, whose words the segment test reads) and a runtime's delete (HK-11)
        const parsed = !segmentWipe && !powershell && parsedWipe(read);
        const runtime = !segmentWipe && !parsed && runtimeWipe(rawCommand, powershell ? null : read, payload, powershell);
        if (!segmentWipe && !parsed && !runtime) return null;
        const shown = powershell || !read ? rawCommand : read.command;
        let target;
        try { target = wipeTargetOf(parsed, shown); }
        catch { target = commandOpening(shown); } // the name is a courtesy: a throw here must never let the delete through
        return {
            detail: parsed || runtime ? { branch: parsed ? 'rm-resolved-target' : 'runtime-delete' } : undefined,
            text: `Blocked: this command recursively deletes \`${target}\`.\n` +
                'The rule blocks a recursive rm of a catastrophic, unrecoverable target (/, ~, $HOME, the cwd, the project or a folder holding ' +
                'it, a bare *, a .git directory or anything in it, or several top-level system dirs at once - read after the command\'s ' +
                'own cd and the variables it sets) - or an unfiltered find -delete / -exec rm, a piped Remove-Item, or a runtime\'s ' +
                'recursive delete (rmtree, rmSync recursive, rm_rf, Directory.Delete), over one - the filesystem has no reflog. A house ' +
                'rule enforced here, no prose copy to consult. ' +
                'Delete a specific subdirectory by name, or filter the find (-name, -path) BEFORE its -delete / -exec, ' +
                'in the same -o branch, instead. A .git directory holds the unpushed commits, stashes and reflog: if the user ' +
                'wants it gone, they run that themselves.\n' + submoduleRoute(parsed),
        };
    };
    const withWipe = (text: string): string =>
    {
        let wipe;
        try { wipe = wipeReason(); }
        catch { return text; } // a failed rm read keeps the lesser harm's own ask, never lets the call through
        if (!wipe) return text;
        if (wipe.detail) global.BLOCK_DETAIL = wipe.detail;
        return `${wipe.text.replace(/\n?$/, '\n')}And ${text.replace(/^BLOCKED: |^Blocked: /, '')}`;
    };
    marketplaceGate(rawCommand);
    marketplaceGate(read.command);
    const losses: Loss[] = [];
    const budget = reader().newRun().budget;
    const overCap: GitCall[] = []; // the destructive calls past the cap: read conservatively below
    const gitIn = (gitCwd: string): GitRun => (argv) => execFileSync(...gitSafe(argv, { cwd: gitCwd, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } })).toString();
    // An abort earlier in the command, of an operation really in progress in that repo (its state file is there now),
    // keyed by the repo's top level - the reset after it is judged without that operation's rows (readLoss).
    const ABORTS: Record<string, string[]> = { merge: ['MERGE_HEAD'], 'cherry-pick': ['CHERRY_PICK_HEAD'], revert: ['REVERT_HEAD'], rebase: ['rebase-merge', 'rebase-apply'], am: ['rebase-apply'] };
    const aborted: Set<string | null> = new Set();
    const topOf = (gitCwd: string): string | null => { try { return gitIn(gitCwd)(['rev-parse', '--show-toplevel']).trim(); } catch { return null; } };
    // A pathspec variable the same command assigned a LITERAL before the call is that literal (hooks review 2026-10-16,
    // sessions 5e550114 and 5e550113: `F=src/big.ts; sed -i ... $F; npm test; git checkout -- $F` was judged as the whole
    // tree and named a dirty file the command never touched). A loop or `read` variable, a `$(...)` value and an unset
    // name stay unknowable - the whole tree.
    const argvOf = (call: GitCall): string[] => (call.argv || []).map((a: string) => (!/\$/.test(a) || !read.literalAt ? a : a.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m: string, br: string | undefined, bare: string | undefined) =>
    {
        const name = ((br || bare) as string);
        if (new RegExp(`\\bfor\\s+${name}\\b|\\bread\\b[^;&|\\n]*\\b${name}\\b|\\b${name}\\+=`).test(read.command)) return m;
        const v = read.literalAt(name, call.at);
        return v === null || v === '' ? m : v;
    })));
    for (const call of read.calls)
    {
        const verb = call.sub;
        if (verb && ABORTS[verb] && (call.argv || []).includes('--abort'))
        {
            const gitCwd = read.callDir(call);
            try
            {
                const run = gitIn(gitCwd);
                const top = topOf(gitCwd);
                if (top && ABORTS[verb].some((n) => fs.existsSync(path.resolve(gitCwd, run(['rev-parse', '--git-path', n]).trim())))) aborted.add(top);
            }
            catch { /* no repo, no operation - nothing changes */ }
            continue;
        }
        if (!verb || !LOSS_VERBS.has(verb)) continue; // `git add`, `git status`, `git log`: nothing to lose, no git spawned
        if (!budget.judge()) { overCap.push(call); continue; }
        const gitCwd = read.callDir(call);
        // argv, never a shell string: the pathspec used to be single-quoted into an execSync line, and on
        // win32 that line runs through cmd.exe, where a single quote is a literal character - git was
        // asked about a file named 'seed.txt' with the quotes, found it clean, and `git restore <dirty
        // file>` passed on every Windows install (measured: the release CI's windows job). stdio: git's
        // own stderr is CAPTURED - inherited, a non-repo path printed `fatal: not a git repository` to the
        // user on a call this gate then PASSED. LC_ALL=C: the dry runs are read by their English words.
        const run = gitIn(gitCwd);
        const isRev = (w: string) =>
        {
            if (!w || w.startsWith('-')) return false;
            try { run(['rev-parse', '--verify', '--quiet', `${w}^{tree}`]); return true; }
            catch { return false; }
        };
        const plan = gitPlan(verb, argvOf(call), isRev);
        if (!plan) continue;
        // A git that cannot answer (not a repo, git absent) is no loss; one that timed out is no answer, and refuses with a retry.
        try { losses.push(...readLoss(plan, run, aborted.size > 0 && aborted.has(topOf(gitCwd))).map((l) => ({ ...l, cwd: gitCwd }))); }
        catch (e) { refuseTimedOut(e, payload); if (gitOverflowed(e)) losses.push({ kind: 'tree', rows: ['git printed more than the guard reads - not judged'], named: false }); }
    }
    // Past the cap each call is still read as one whole-tree discard where it runs - and now ALSO by its own plan when
    // that is no tree plan: the whole-tree read counts no untracked file and reads no stash, so 48
    // judged calls then `git clean -fd` or `git stash clear` passed (audit 2026-10-08, replayed). A plan is read from the
    // argv alone (no rev lookup - a checkout's word is a path, judged as the whole tree anyway), once per directory and
    // kind, at most OVER_CAP_READS of them; past that the rest is a loss nobody read, never let through.
    const OVER_CAP_READS = 16;
    const unread = (why: string) => losses.push({ kind: 'tree', rows: [why], named: false });
    const overCapRead = (plan: Plan, gitCwd: string, seen: Set<string>) =>
    {
        const key = `${gitCwd}|${plan.kind}|${plan.kind === 'tree' ? '' : JSON.stringify(plan)}`;
        if (seen.has(key)) return;
        seen.add(key);
        if (seen.size > OVER_CAP_READS) { if (seen.size === OVER_CAP_READS + 1) unread(`more distinct git calls than the guard reads (${OVER_CAP_READS}) - not judged`); return; }
        try { losses.push(...readLoss(plan, gitIn(gitCwd))); }
        catch (e) { refuseTimedOut(e, payload); if (gitOverflowed(e)) unread('git printed more than the guard reads - not judged'); }
    };
    const seenOverCap: Set<string> = new Set();
    for (const call of overCap)
    {
        const gitCwd = read.callDir(call);
        overCapRead({ kind: 'tree', paths: [], target: undefined }, gitCwd, seenOverCap);
        let own = null;
        try { own = gitPlan((call.sub as string), argvOf(call), () => false); } catch { own = null; }
        if (own && own.kind !== 'tree') overCapRead(own, gitCwd, seenOverCap);
    }
    // Text the reader could not read (an alias git cannot answer, a subcommand xargs supplies, text past the scan budget
    // that names git) is judged as a whole-tree discard where the shell runs, as the scan budget promises
    // (hook-prelude.mts SCAN_LIMITS: 'never let through') - it passed unjudged before (audit 2026-10-08).
    if (read.unreadAt >= 0)
    {
        const gitCwd = path.resolve(payload.cwd || root);
        overCapRead({ kind: 'tree', paths: [], target: undefined }, gitCwd, seenOverCap);
    }

    // A worktree removed over uncommitted work is that work discarded (guard-catastrophic-rm-trees.mts). With that module
    // missing, broken, empty or throwing, nothing can read what a worktree holds: a forced `git worktree remove` and a
    // recursive `rm` whose own word is a folder holding a `.git` file ask, and a removal is told the check did not run.
    let trees: typeof import('./guard-catastrophic-rm-trees.mts') | null = null;
    let removals: Loss[] = [];
    try
    {
        trees = require('./guard-catastrophic-rm-trees.mts') as typeof import('./guard-catastrophic-rm-trees.mts');
        removals = trees.removalLosses(read, argvOf, path.resolve(payload.cwd || root));
    }
    catch
    {
        trees = null;
        const forced = read.calls.some((c) => c.sub === 'worktree' && argvOf(c)[0] === 'remove' && argvOf(c).some((w) => FORCED_RE.test(w)));
        removals = forced ? [{ kind: 'tree', rows: ['a forced worktree removal, and what it holds cannot be checked'], named: true }] : [];
        const { recursive, holdsTree } = rmOfTrees(read, path.resolve(payload.cwd || root));
        if (holdsTree) removals.push({ kind: 'tree', rows: ['a recursive removal of a worktree, and what it holds cannot be checked'], named: true });
        if (recursive || read.calls.some((c) => c.sub === 'worktree' && argvOf(c)[0] === 'remove'))
            process.stderr.write('alfred-code guard-catastrophic-rm: the worktree check did not run (guard-catastrophic-rm-trees.mts did not load).\n');
    }
    // ONE block for the whole command: the losses grouped by what they destroy, every row named.
    const groupsOf = (list: Loss[]): Map<string, Group> =>
    {
        const groups: Map<string, Group> = new Map();
        for (const l of list)
        {
            if (!l.rows.length) continue;
            const g = groups.get(l.kind) || { kind: l.kind, rows: [], named: true };
            for (const r of l.rows) if (!g.rows.includes(r)) g.rows.push(r);
            g.named = g.named && Boolean(l.named);
            groups.set(l.kind, g);
        }
        return groups;
    };
    const discards = groupsOf(losses);
    const groups = groupsOf([...losses, ...removals]);
    // One discard or stash call alone, read whole: a ref the same command moves first is not the ref judged (review F4).
    // A loop or xargs runs one call many times (re-review N4).
    const whole = overCap.length === 0 && read.unreadAt < 0 && !LOOPED_RE.test(read.command || rawCommand);
    const calls = read.calls.filter((c) => c.sub && (LOSS_VERBS.has(c.sub) || c.sub === 'stash') && !stashRead(c)).length;
    if ((discards.size && !discardConsented(payload, [...discards.values()], losses, gitIn, whole && calls === 1))
        || (removals.length && !trees?.removalCleared(payload, removals, whole && calls === 0 && removals.length === 1)))
    {
        const kinds = [...groups.values()];
        const entries = (n: number) => `entr${n === 1 ? 'y' : 'ies'}`;
        const unseenOnly = (g: Group) => g.rows.every((r) => r.startsWith('!! '));
        // The prompt shows the first sentence alone, so the names of the unseen files stand in it.
        const head = (g: Group) =>
        {
            if (g.kind === 'stash') return `this destroys ${g.rows.length} stash ${entries(g.rows.length)}: 'drop' deletes the stash ${entries(g.rows.length)}, and ${g.rows.length === 1 ? 'its' : 'their'} changes are gone.\nA dropped stash leaves no reflog entry to recover it from.`;
            const where = g.named ? 'the path(s) this command names' : 'the working tree';
            const unseen = g.rows.filter((r) => r.startsWith('!! ')).map((r) => r.slice(3)).join('; ');
            if (unseenOnly(g)) return `this deletes ${unseen} under ${where}, and git keeps no copy of them.`;
            return `this ${unseen ? `deletes ${unseen} and ` : ''}discards uncommitted work in ${g.rows.filter((r) => !r.startsWith('!! ')).length} file(s) under ${where}, and there is\nno reflog for a working tree - once it is gone it is gone.`;
        };
        // The '!!' rows of a removal go first, so no cut of the list loses them.
        const body = kinds.map((g, k) => `${k ? 'And ' : 'Blocked: '}${head(g)}\n` +
            [...g.rows].sort((a, b) => Number(b.startsWith('!! ')) - Number(a.startsWith('!! '))).slice(0, 10).map((r) => `  ${r}`).join('\n') +
            (g.rows.length > 10 ? `\n  ... and ${g.rows.length - 10} more` : '')).join('\n');
        const one = kinds.length === 1 ? (kinds[0] as Group).kind : '';
        const onlyUnseen = one === 'tree' && unseenOnly(kinds[0] as Group);
        const keep = one === 'stash' ? 'Keep the stash instead: leave it, or `git stash apply` it first.'
            : onlyUnseen ? 'Keep them instead: copy them out of the worktree first - `git stash -u` leaves ignored files behind.'
            : one === 'tree' ? 'Keep the work instead: `git stash -u`, or commit it.'
                : 'Keep it all instead: run none of it; `git stash -u` or commit the work first.';
        const narrow = one === 'stash' ? 'Narrow it: drop ONE named entry instead of every one.\n'
            : groups.has('tree') && !onlyUnseen ? 'Narrow it: name the ONE file to revert instead of the whole tree.\n' : '';
        blockCall(payload, 'critical', withWipe(
            body +
            `\nA house rule enforced here, no prose copy to consult - same class as the recursive-rm gate in this file.` +
            `\n${keep}\n` + narrow +
            `Reverting these files with Edit or Write instead is the same discard. A line this session added itself - a debug\n` +
            `probe, a temporary log - is not that work: take out only those lines with Edit and leave the rest.\n`));
    }

    // PowerShell carries no `sh -c` script, and its Windows roots (`C:\`) must reach the target test as written - with
    // every backslash read as the path separator it is there (its escape is the backtick): `.\`, `.\*` and `..\` kept
    // the backslash and named no catastrophic target, so `Remove-Item -Recurse -Force .\` passed (audit 2026-10-08).
    const wipe = wipeReason();
    if (!wipe)
    {
        process.exit(0);
    }
    if (wipe.detail) global.BLOCK_DETAIL = wipe.detail;

    blockCall(payload, 'critical', wipe.text);
}

// main starts after the thin entry has set module.exports. runGuard (shell-guards-command.mts) imports this module afresh per call and
// awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process whose main threw did, with exit code 1.
// The LAST statement sets the marker, which the entry and the runner ask for and `ran` waits for (shell-guards-command.mts).
export let LOADED_WHOLE = false;
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() => (LOADED_WHOLE ? main() : undefined)) : undefined;
LOADED_WHOLE = true;
