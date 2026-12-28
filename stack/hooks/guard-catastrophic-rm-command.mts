// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// PreToolUse gate: block a recursive `rm` of a catastrophic, unrecoverable target.
// The filesystem has no reflog, so this is the rm analog of the protected-branch
// force-push guard (guard-protected-force-push.js) - a deterministic, catastrophic,
// irreversible event enforced by a hook, not left to prose. Reads the tool-call
// JSON on stdin. A call it stops is asked about or denied (blockCall), every other one passes.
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
// The git half (guard-catastrophic-rm-discards.mts) reads EVERY git call in the command from its argv - flags anywhere, a
// tree-ish before the paths - and judges each by what it would destroy: the dirty paths a discard
// names, what `clean -n` of the same flags lists (ignored files included) and a stash entry. One block names
// every loss. Ceilings: a loss read past its 5s git timeout refuses with a retry, and a command with more
// destructive git calls than the scan budget's `gitJudged` reads the rest as one whole-tree discard. A reflog
// expire, a prune and a gc are not read (complexity stage 1 B6: 0 fires in 442 sessions).
import fs, { existsSync, realpathSync } from 'fs';
import { createRequire } from 'node:module';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { reader, shellWrites } from './guard-catastrophic-rm-base.mts';
import { CARRIER_WORDS_RE, FORCED_RE, GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_ROUTE, LOOPED_RE, LOSS_VERBS, PIPED_SCRIPT, PS_COMMENT_RE, RM_TARGETS } from './guard-catastrophic-rm-constants.mts';
import { argvOf, discardConsented, readDiscards } from './guard-catastrophic-rm-discards.mts';
import { homed, isLinkedTree } from './guard-catastrophic-rm-effects.mts';
import { gitTimedOut, stashRead } from './guard-catastrophic-rm-loss.mts';
import { setAnchors } from './guard-catastrophic-rm-paths.mts';
import { runtimeWipe } from './guard-catastrophic-rm-runtime.mts';
import { dataBlanked, prose } from './guard-catastrophic-rm-spans.mts';
import { commandOpening, isCatastrophicRm, parsedWipe, submoduleRoute, wipeTargetOf } from './guard-catastrophic-rm-target.mts';
import { MARKETPLACE_ROUTE, MARKETPLACE_TEXT, groupsOf, joined, lossText, unscopedMarketplace, wipeText } from './guard-catastrophic-rm-text.mts';
import type { Env, GitCall, GitRead, Harm, Loss, Payload } from './guard-catastrophic-rm-types.mts';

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
            if (isLinkedTree(path.resolve(read.vars?.pwdAt(at) ?? cwd, homed(written)))) found.holdsTree = true;
        }
    }
    return found;
}
// A worktree removed over uncommitted work is that work discarded (guard-catastrophic-rm-trees.mts). With that module
// missing, broken, empty or throwing, nothing can read what a worktree holds: a forced `git worktree remove` and a
// recursive `rm` whose own word is a folder holding a `.git` file ask, and a removal is told the check did not run.
function readRemovals(read: GitRead, shellDir: string): { removals: Loss[], cleared: (payload: Payload, losses: Loss[], single: boolean) => boolean }
{
    const argv = (call: GitCall): string[] => argvOf(read, call);
    try
    {
        const trees = require('./guard-catastrophic-rm-trees.mts') as typeof import('./guard-catastrophic-rm-trees.mts');
        return { removals: trees.removalLosses(read, argv, shellDir), cleared: trees.removalCleared };
    }
    catch
    {
        const removes = read.calls.filter((c) => c.sub === 'worktree').map(argv).filter((words) => words[0] === 'remove');
        const removals: Loss[] = [];
        if (removes.some((words) => words.some((w) => FORCED_RE.test(w)))) removals.push({ kind: 'tree', rows: ['a forced worktree removal, and what it holds cannot be checked'], named: true });
        const { recursive, holdsTree } = rmOfTrees(read, shellDir);
        if (holdsTree) removals.push({ kind: 'tree', rows: ['a recursive removal of a worktree, and what it holds cannot be checked'], named: true });
        if (recursive || removes.length)
            process.stderr.write('alfred-code guard-catastrophic-rm: the worktree check did not run (guard-catastrophic-rm-trees.mts did not load).\n');
        return { removals, cleared: () => false };
    }
}

type Wipe = { detail: { branch: string } | undefined, text: string };
// The recursive-delete verdict of the command as the block text, or null. The prompt is the user's basis for a Yes,
// so a lesser harm (a one-file discard, a marketplace removal) never speaks alone for a command that also deletes
// a catastrophic target (final review 2026-11-26): that sentence goes first and the others follow as 'And ...'.
// PowerShell's Windows roots (`C:\`) must reach the target test as written - with every backslash read as the path
// separator it is there: `.\`, `.\*` and `..\` kept the backslash and named no catastrophic target, so
// `Remove-Item -Recurse -Force .\` passed (audit 2026-10-08).
function wipeReason(rawCommand: string, powershell: boolean, read: GitRead, payload: Payload): Wipe | null
{
    setAnchors(payload);
    const text = reader().blankHeredocs(powershell ? rawCommand.replace(/\\/g, '/') : read.command);
    // PowerShell's block comment is judged both ways: `<#` in a string opens none
    const segmentWipe = powershell ? isCatastrophicRm(text, true) || (text.includes('<#') && isCatastrophicRm(text.replace(PS_COMMENT_RE, ' '), true))
        : isCatastrophicRm(dataBlanked(reader().blankComments(text)));
    // the parsed operands (HK-08..HK-10; never a PowerShell text, whose words the segment test reads) and a runtime's delete (HK-11)
    const parsed = !segmentWipe && !powershell && parsedWipe(read);
    const runtime = !segmentWipe && !parsed && runtimeWipe(rawCommand, powershell ? null : read, payload, powershell);
    if (!segmentWipe && !parsed && !runtime) return null;
    const shown = powershell ? rawCommand : read.command;
    let target;
    try { target = wipeTargetOf(parsed, shown); }
    catch { target = commandOpening(shown); } // the name is a courtesy: a throw here must never let the delete through
    return { detail: parsed || runtime ? { branch: parsed ? 'rm-resolved-target' : 'runtime-delete' } : undefined, text: wipeText(target, submoduleRoute(parsed)) };
}

// A loss read that timed out refuses with a retry; any other failure was git's own answer and is no loss.
function refuseTimedOut(e: unknown, input: Payload): void
{
  if (gitTimedOut(e)) blockCall(input, 'route', GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_ROUTE);
}

// A discard whose whole repository is in the scratchpad, while the user is away (away-acts-files.mts). The guard's own reader and
// the judge's must count the same calls, so one that only one of them sees passes nothing. A module that is not there, a command
// not read whole or a throw leaves the block as it was.
function awayDiscard(payload: Payload, read: GitRead, losses: Loss[], whole: boolean, command: string, shellDir: string): boolean
{
    let settle: typeof import('./away-acts.mts').settleAway;
    let call: Parameters<typeof settle>[0];
    try
    {
        settle = (require('./away-acts.mts') as typeof import('./away-acts.mts')).settleAway;
        const judge = require('./away-acts-files.mts') as typeof import('./away-acts-files.mts');
        call = {
            payload, guard: 'guard-catastrophic-rm', kind: 'discard',
            judge: (tools) =>
            {
                const calls = read.calls.filter((c) => c.sub && judge.countedVerb(c.sub));
                const seen = whole ? judge.discardsRead(command, shellDir, calls.length) : null;
                const cwds = losses.map((loss) => loss.cwd ?? '');
                return judge.scratchDiscard({ cwds: [...(seen?.dirs ?? []), ...cwds], calls: calls.map((c) => [c.sub as string, ...argvOf(read, c)]), whole: Boolean(seen) && cwds.every(Boolean), payload }, tools);
            },
        };
    }
    catch { return false; }
    return settle(call);
}

// The one command an approved plan's `Act:` line names, where all it deletes lies outside the project (away-acts-plan.mts).
function actOpened(payload: Payload, command: string): boolean
{
    if (payload.tool_name !== 'Bash') return false;
    try
    {
        const plan = require('./away-acts-plan.mts') as typeof import('./away-acts-plan.mts');
        return plan.removesOutside(payload, command) && plan.takeAct(payload, command);
    }
    catch { return false; }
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

    // The command is read once by the shared reader (`gitText`): a quoted span, a heredoc body and an `echo`'d
    // sentence are data, a script a shell runs is shell. PowerShell's backslash is a literal path separator and its escape
    // is the backtick, while the reader takes a backslash for an escape and a backtick for a substitution (`src\a.txt`
    // named no file and its discard passed): the text goes in with the two swapped, a translation and no second parser.
    const powershell = /powershell/i.test(String(payload.tool_name || ''));
    const shellDir = path.resolve(payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
    const read = reader().gitText(powershell ? rawCommand.replace(/\\/g, '\\\\').replace(/`([\s\S])/g, '\\$1') : rawCommand, shellDir) as GitRead;
    const wipeOf = (): Wipe | null => wipeReason(rawCommand, powershell, read, payload);
    const withWipe = (text: string): string =>
    {
        let wipe;
        try { wipe = wipeOf(); }
        catch { return text; } // a failed rm read keeps the lesser harm's own ask, never lets the call through
        if (!wipe) return text;
        if (wipe.detail) global.BLOCK_DETAIL = wipe.detail;
        return joined(wipe.text, text);
    };

    // over the shared reader's text too, which joins every carried script (`bash -c '...'`)
    if (unscopedMarketplace(powershell ? rawCommand : prose(rawCommand)) || unscopedMarketplace(powershell ? read.command : prose(read.command)))
    {
        global.BLOCK_DETAIL = { branch: 'marketplace-remove-unscoped' };
        blockCall(payload, 'route', withWipe(MARKETPLACE_TEXT), MARKETPLACE_ROUTE);
    }

    // A discard is the same class as a recursive rm - the working tree is the only copy, and no reflog entry brings it back.
    const { losses, whole, listed } = readDiscards(read, shellDir, (error) => refuseTimedOut(error, payload));
    const { removals, cleared } = readRemovals(read, shellDir);
    const discards = groupsOf(losses);
    // One discard or stash call alone, read whole: a ref the same command moves first is not the ref judged (review F4).
    // A loop or xargs runs one call many times (re-review N4); a discard of paths that were read is one act, however often it runs.
    const text = read.command || rawCommand;
    const alone = whole && !LOOPED_RE.test(listed ? text.replace(CARRIER_WORDS_RE, ' ') : text);
    const calls = read.calls.filter((c) => c.sub && (LOSS_VERBS.has(c.sub) || c.sub === 'stash') && !stashRead(c)).length;
    if (((discards.size && !discardConsented(payload, [...discards.values()], losses, alone && calls === 1))
        || (removals.length && !cleared(payload, removals, alone && calls === 0 && removals.length === 1)))
        && !(removals.length === 0 && awayDiscard(payload, read, losses, whole, rawCommand, shellDir)))
        blockCall(payload, 'critical', withWipe(lossText(groupsOf([...losses, ...removals]))));

    const wipe = wipeOf();
    if (!wipe)
    {
        process.exit(0);
    }
    if (wipe.detail) global.BLOCK_DETAIL = wipe.detail;

    if (!discards.size && !removals.length && actOpened(payload, rawCommand)) process.exit(0);
    blockCall(payload, 'critical', wipe.text);
}

// main starts after the thin entry has set module.exports. runGuard (shell-guards-runner.mts) imports this module afresh per call and
// awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process whose main threw did, with exit code 1.
// The LAST statement sets the marker, which the entry and the runner ask for and `ran` waits for (shell-guards-runner.mts).
export let LOADED_WHOLE = false;
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() => (LOADED_WHOLE ? main() : undefined)) : undefined;
LOADED_WHOLE = true;
