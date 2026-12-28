// The uncommitted work and the stashes the command's git calls destroy, and whether the user's own word or the run's own work
// clears them. EVERY git call is read, as git reads its argv (flags anywhere, a tree-ish before the paths): judging only the
// first let `git reset --hard && git clean -fd` delete an untracked file the reset keeps. Each is judged by what it would
// destroy - the dirty paths, what a `clean -n` of the same flags lists, the stash entries it names - so a clean tree passes.
import { createRequire } from 'node:module';
import path from 'node:path';
import { reader } from './guard-catastrophic-rm-base.mts';
import { ABORTS, CD_AGAIN, CD_CHAIN, CD_WORD_FOLDER, CHAINED, CHAIN_BREAK, CONDITION_OPEN, DIFF_AS_READ, ERREXIT, ERREXIT_OFF, JOINED_LINE, LOSS_VERBS, MADE_FOLDER, MOVES_RE, NEST_ROUNDS, OPEN_COMPOUND, OPEN_GROUP, OVER_CAP_READS, QUOTED_WORD, STATEMENT_END, STATEMENT_START, WHOLE_COMPOUND, WHOLE_GROUP } from './guard-catastrophic-rm-constants.mts';
import { gitIn, onDisk } from './guard-catastrophic-rm-effects.mts';
import { gitPlan, readLoss, unreadWhy } from './guard-catastrophic-rm-loss.mts';
import { argvsOf, wordValue } from './guard-catastrophic-rm-path-words.mts';
import type { Consent, GitCall, GitRead, Group, Loss, Payload, Plan, Refuse } from './guard-catastrophic-rm-types.mts';
const require = createRequire(import.meta.url);

const unread = (why: string): Loss => ({ kind: 'tree', rows: [why], named: false });
const topOf = (gitCwd: string): string | null => { try { return gitIn(gitCwd)(['rev-parse', '--show-toplevel']).trim(); } catch { return null; } };

// A call's words, each variable the command gave a literal put in (wordValue).
export const argvOf = (read: GitRead, call: GitCall): string[] => (call.argv || []).map((word) => wordValue(read, word, call.at));

// An abort of an operation really in progress in that repo (its state file is there now), kept by the repo's top level: the
// reset after it is judged without that operation's rows (readLoss).
function noteAbort(states: string[], gitCwd: string, aborted: Set<string | null>): void
{
    try
    {
        const run = gitIn(gitCwd);
        const top = topOf(gitCwd);
        if (top && states.some((name) => onDisk(path.resolve(gitCwd, run(['rev-parse', '--git-path', name]).trim())))) aborted.add(top);
    }
    catch { /* no repo, no operation - nothing changes */ }
}

// Whether a `.` of this call surely names the folder the guard read it in: a `-C` with no move in the shell before it, or
// a `cd` chain joined by `&&` alone. Behind anything that can skip or fork a `cd` it is judged as the whole tree.
function folderAlone(read: GitRead, call: GitCall): boolean
{
    const before = read.command.slice(0, call.at);
    // `xargs` and `parallel` add pathspecs nobody read
    if (call.xargs || call.via === 'runner' || call.dirs.some((dir) => /[$`]/.test(dir))) return false;
    return CD_CHAIN.test(before) || (call.dirs.length > 0 && !MOVES_RE.test(before));
}

// Whether the shell surely stands in the folder of the last `cd` of `before`, or runs nothing, when the text there ends:
// a `cd` that fails stops an errexit shell, where it is a statement of its own, and its own `&&` chain; and a folder
// the text makes is there by then.
function cdHolds(before: string): boolean
{
    const cd = [...before.matchAll(CD_WORD_FOLDER)].at(-1);
    if (!cd) return false;
    const rest = before.slice(cd.index + 2 + (cd[1] as string).length + (cd[2] as string).length);
    if (CD_AGAIN.test(rest)) return false; // a later `cd` with no folder of its own
    const folder = (cd[2] as string).replace(/^["']|["']$/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // a `mkdir` in a heredoc body or behind a separator in quotes is text, and makes nothing
    const plain = reader().blankHeredocs(before.slice(0, cd.index)).replace(QUOTED_WORD, (word) => (CHAIN_BREAK.test(word) ? '""' : word)).replace(JOINED_LINE, ' ');
    if (new RegExp(MADE_FOLDER.replaceAll('%', () => folder)).test(plain)) return true;
    const head = before.slice(0, cd.index).replace(JOINED_LINE, ' ');
    if (ERREXIT.test(head) && !ERREXIT_OFF.test(before) && STATEMENT_START.test(head) && !CONDITION_OPEN.test(head) && STATEMENT_END.test(rest)) return true;
    if (!CHAINED.test(rest)) return false;
    let chain = rest.replace(QUOTED_WORD, (word, double?: string, single?: string) => (double === '"' || single === "'" ? '""' : word)).replace(JOINED_LINE, ' ');
    for (let round = 0, last = ''; last !== chain; round++)
    {
        if (round === NEST_ROUNDS) return false;
        last = chain;
        chain = chain.replace(WHOLE_GROUP, ' ').replace(WHOLE_COMPOUND, ' ');
    }
    return !CHAIN_BREAK.test(chain.replace(OPEN_GROUP, '').replace(OPEN_COMPOUND, ''));
}

function lossOfCall(verb: string, argv: string[], gitCwd: string, aborted: Set<string | null>, refuse: Refuse, alone: boolean): Loss[]
{
    const run = gitIn(gitCwd);
    const isRev = (word: string): boolean =>
    {
        if (!word || word.startsWith('-')) return false;
        try { run(['rev-parse', '--verify', '--quiet', `${word}^{tree}`]); return true; }
        catch { return false; }
    };
    const plan = gitPlan(verb, argv, isRev);
    if (!plan) return [];
    // A git that cannot answer (not a repo, git absent) is no loss; one that timed out is no answer, and is refused with a retry.
    // One that printed too much, or that names too many paths to be started, is a loss nobody read.
    try { return readLoss(plan, run, aborted.size > 0 && aborted.has(topOf(gitCwd)), alone).map((loss) => ({ ...loss, cwd: gitCwd })); }
    catch (error) { refuse(error); const why = unreadWhy(error); return why ? [unread(why)] : []; }
}

// Past the cap each call is still read as one whole-tree discard where it runs - and ALSO by its own plan when
// that is no tree plan: the whole-tree read counts no untracked file and reads no stash, so 48
// judged calls then `git clean -fd` or `git stash clear` passed (audit 2026-10-08, replayed). A plan is read from the
// argv alone (no rev lookup - a checkout's word is a path, judged as the whole tree anyway), once per directory and
// kind, at most OVER_CAP_READS of them; past that the rest is a loss nobody read, never let through.
function overCapLosses(read: GitRead, calls: GitCall[], shellDir: string, refuse: Refuse): Loss[]
{
    const losses: Loss[] = [];
    const seen: Set<string> = new Set();
    const readOnce = (plan: Plan, gitCwd: string): void =>
    {
        const key = `${gitCwd}|${plan.kind}|${plan.kind === 'tree' ? '' : JSON.stringify(plan)}`;
        if (seen.has(key)) return;
        seen.add(key);
        if (seen.size > OVER_CAP_READS) { if (seen.size === OVER_CAP_READS + 1) losses.push(unread(`more distinct git calls than the guard reads (${OVER_CAP_READS}) - not judged`)); return; }
        try { for (const item of readLoss(plan, gitIn(gitCwd))) losses.push(item); }
        catch (error) { refuse(error); const why = unreadWhy(error); if (why) losses.push(unread(why)); }
    };
    const wholeTree: Plan = { kind: 'tree', paths: [], target: undefined };
    for (const call of calls)
    {
        const gitCwd = read.callDir(call);
        readOnce(wholeTree, gitCwd);
        for (const argv of argvsOf(read, call, null).argvs)
        {
            let own: Plan | null = null;
            try { own = gitPlan(call.sub as string, argv, () => false); } catch { /* no plan of its own: the whole tree stands */ }
            if (own && own.kind !== 'tree') readOnce(own, gitCwd);
        }
    }
    // Text the reader could not read (an alias git cannot answer, a subcommand xargs supplies, text past the scan budget
    // that names git) is judged as a whole-tree discard where the shell runs, as the scan budget promises
    // (hook-prelude.mts SCAN_LIMITS: 'never let through') - it passed unjudged before (audit 2026-10-08).
    if (read.unreadAt >= 0) readOnce(wholeTree, shellDir);
    return losses;
}

// What the command's git calls lose. `whole`: every destructive call was read within the scan budget. `listed`: something
// carries one of them, and each word it hands over was read.
export function readDiscards(read: GitRead, shellDir: string, refuse: Refuse): { losses: Loss[], whole: boolean, listed: boolean }
{
    const losses: Loss[] = [];
    const budget = reader().newRun().budget;
    const overCap: GitCall[] = [];
    const aborted: Set<string | null> = new Set();
    let listed = false;
    for (const call of read.calls)
    {
        const verb = call.sub;
        const states = verb && ABORTS[verb];
        if (states && (call.argv || []).includes('--abort')) { noteAbort(states, read.callDir(call), aborted); continue; }
        if (!verb || !LOSS_VERBS.has(verb)) continue; // `git add`, `git status`, `git log`: nothing to lose, no git spawned
        if (!budget.judge()) { overCap.push(call); continue; }
        const judged = argvsOf(read, call, refuse);
        listed ||= judged.listed;
        const alone = folderAlone(read, call);
        // `cd nope; git checkout -- a.txt` stays where the shell is when the cd fails; behind `cd x &&` git runs in x or not
        // at all, so a folder an earlier step makes (`git clone u x && cd x && ...`) is not the shell's own
        const moved = read.callDir(call);
        const gitCwd = !alone && !onDisk(moved) && !cdHolds(read.command.slice(0, call.at)) ? shellDir : moved;
        for (const argv of judged.argvs)
        {
            for (const item of lossOfCall(verb, argv, gitCwd, aborted, refuse, alone)) losses.push(item);
        }
    }
    for (const item of overCapLosses(read, overCap, shellDir, refuse)) losses.push(item);
    return { losses, whole: overCap.length === 0 && read.unreadAt < 0, listed };
}

// A discard the user's own typed word asked for, or one that loses only this session's own lines, runs unasked
// (discard-consent.mts, the user's request of 2026-11-27). No module, no transcript or a git that cannot answer: it asks.
export function discardConsented(payload: Payload, groups: Group[], losses: Loss[], single: boolean): boolean
{
    let consent: Consent;
    try { consent = require('./discard-consent.mts') as typeof import('./discard-consent.mts'); } catch { return false; }
    let isHarness: (text: string) => boolean = () => false;
    try { isHarness = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).harnessPrompt; } catch { /* no prelude: every typed row reads as typed */ }
    const diffOf = (loss: Loss, row: string) =>
    {
        if (!loss.cwd) return null;
        try
        {
            const run = gitIn(loss.cwd);
            const top = run(['rev-parse', '--show-toplevel']).trim();
            if (loss.kind === 'stash')
            {
                const ref = ((consent.STASH_ROW_RE.exec(row) as RegExpExecArray)[1] as string);
                try { run(['rev-parse', '--verify', '--quiet', `${ref}^3`]); return null; } catch { /* no untracked part: judged */ }
                // The index the stash saved is a third copy unless it equals the base or the tree (review F10).
                const same = (a: string, b: string) => { try { run(['diff', '--quiet', a, b]); return true; } catch { return false; } };
                if (!same(`${ref}^1`, `${ref}^2`) && !same(`${ref}^2`, ref)) return null;
                return { top, diff: run([...DIFF_AS_READ, 'stash', 'show', '-p', '--no-color', '--no-ext-diff', ref]) };
            }
            const file = (consent.TREE_ROW_RE.exec(row) as RegExpExecArray)[3];
            return { top, diff: run([...DIFF_AS_READ, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD', '--', `:(top)${file}`]) };
        }
        catch { return null; }
    };
    if (consent.discardCleared({ transcriptPath: payload.transcript_path, groups, losses, diffOf, isHarness, single, seat: Boolean(payload.agent_id), callId: payload.tool_use_id || null })) return true;
    // Under auto-run the run's own worktree (run-made.mts). A module that is missing or broken passes nothing.
    try { return (require('./run-made.mts') as typeof import('./run-made.mts')).runMadeDiscard(payload, losses, single); }
    catch { return false; }
}
