// PreToolUse gate (matchers: Bash|PowerShell|Monitor and ^mcp__.*): the PUBLISH ceremony, mechanized - one hook because commit
// and push are one gate family and share the receipt machinery (the `-receipts` and `-steps` parts beside this file) and
// the one shell reader, shell-writes.mts. A non-trivial
// `git commit` runs only after the house review gate (task-verify-code or review-code, plus
// review-security on auth/crypto/data-access paths) or the user's explicit waiver -
// recorded as a receipt file the gate step writes. Prose measured unreliable: 8 ungated
// commit events across 6 audited sessions, including one where the git rule was
// provably read into context the same session and skipped anyway, and one commit with
// no user authorization at all. A trivial diff (the bar below) skips the receipt, never the user's
// commit consent. A block asks or denies through hook-prelude.mts askOrBlock; with no prelude it
// exits 2 (stderr fed back to the model). An allowed act exits 0.
// The PUBLISH half: `git push` and `gh pr merge` put the work where other people (and CI) get
// it, and NOTHING gated them - replayed across four bundles, every push and merge passed every
// guard. In one session the FIRST state-changing act of the run published unpushed commits 18
// minutes before any receipt existed, and 40 files reached a shared `develop` ungated. Same
// receipt shape, its own file (<data root>/state/approvals/PUSH-GATE), and `guard-ungated-commit:push` in ALFRED_CODE_HOOKS_OFF turns
// it off for a repo whose remote is already gated by branch protection or a required review.
// Receipt lifecycle: the gate step writes <data root>/state/approvals/COMMIT-GATE when its checks
// pass (VERIFIED <scope>) or the user explicitly waives (WAIVED - "<their words>");
// the commit turn clears it after the commit lands. Receipts older than
// MAX_RECEIPT_AGE_MS are treated as absent - the stale-stamp lesson from the approval
// gate (a leftover stamp silently authorized later, unrelated runs).
import fs, { existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AskMatch, CommitMatch, GitSafe, Payload, Prelude, WriteFn } from './guard-ungated-commit-types.mts';
import { HISTORY_MOVER, LAYOUT_MISSING_BRANCH, LAYOUT_MISSING_ROUTE, LAYOUT_MISSING_TEXT, PREPARED_PR, PREPARE_HINT, PUBLISH_VERB, prelude, pushDry, newestTurnBars, receiptMayOpen, trivialConsent } from './guard-ungated-commit-receipts.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { COMMIT_HARM, runsFirst, publishVerb, receiptRead } from './guard-ungated-commit-steps-1.mts';
import { commitHeld, prRefusedLast, pushRefused, transcriptScan } from './guard-ungated-commit-steps-2.mts';
import { callActs } from './guard-ungated-commit-receipts.mts';
import { budgetSpent, receiptOpts, sessionStartMs, takenExcluded } from './guard-ungated-commit-steps-3.mts';
import { holdsWord, judgeReceipt, readReceipt, recordTrivial, unprovenWord } from './guard-ungated-commit-steps-4.mts';
import { sameBlockSeen, stagedFindings } from './guard-ungated-commit-steps-5.mts';
import { entryRun1, entryRun2, entryRun3, entryRun4, entryRun5, entryRun6, entryRun7, entryRun8, entryRun9 } from './guard-ungated-commit-runs-1.mts';
const ENTRY_FILE = fileURLToPath(new URL('./guard-ungated-commit.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);
// Each git call this guard runs stops after this long. At 5 s a Windows VM under load cut the commit set's `git diff`, and
// the commit passed unread (gate 2026-12-08).
const GIT_TIMEOUT_MS = 15000;
// All the git calls of one run share this budget: about a dozen calls in series, each allowed 15 s, ran a slow machine past the
// host's hook timeout, and the host then blocks the call with no reason. A call with no time left is a timeout, and the retry
// refusal below answers it. The shell dispatcher runs this guard in-process and sets `GUARD_START`, so there the budget counts from
// the gate's own start, not from a process start its boot and the guards ahead of it have spent; as its own process (the MCP
// route) it counts from the process start.
export const GIT_BUDGET_MS = 8000;
const PROCESS_START = (global as { GUARD_START?: number }).GUARD_START ?? Date.now() - Math.round(process.uptime() * 1000);
const gitTimeout = () => Math.max(1, Math.min(GIT_TIMEOUT_MS, PROCESS_START + GIT_BUDGET_MS - Date.now()));
// A git call its timeout cut off: Node's ETIMEDOUT, or a kill signal with no exit status. Such a commit is refused with a
// retry, never let through: a busy machine is no reason to skip the receipt.
// An output past the buffer (ENOBUFS) is killed with a signal too: no timeout, since a retry overflows again.
export const gitTimedOut = (e: unknown): boolean => e instanceof Error && !('code' in e && e.code === 'ENOBUFS')
  && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));
const GIT_TIMEOUT_BLOCK = `Blocked: git commit - the guard's git reads ran past their ${GIT_BUDGET_MS / 1000}s budget, so the guard could not read what this commit takes in. A busy machine does this; nothing is wrong with the commit itself. Run the same commit again.`;
const GIT_TIMEOUT_ROUTE = 'run the same commit again';
// The publish half names the act the gate refused (`shown`: `git push`, `merge`, `release` ...), so a forge merge is not
// called a push.
const gitTimeoutPublishBlock = (verb: string) => `Blocked: ${verb} - the guard's git reads ran past their ${GIT_BUDGET_MS / 1000}s budget, so the guard could not read what this publishes. A busy machine does this; nothing is wrong with the call itself. Run the same command again.`;
const GIT_TIMEOUT_PUBLISH_ROUTE = 'run the same command again';

function main(): void {
  const ctx = {} as UngatedCommitContext;
  ctx.gitTimeout = gitTimeout;
  ctx.gitTimedOut = gitTimedOut;
  ctx.ENTRY_FILE = ENTRY_FILE;

// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
ctx.docsRootEnv = docsRootEnv;
// 2.8.0 layout (layout.mts, copied beside this hook): receipts in <data root>/state/approvals/, session scratch in
// state/sessions/, the session records in state/history/; null where the module is missing - a broken install, since every
// route ships it - and refuseNoLayout then refuses each act the gate judges, with the update route.
ctx.layout = null;
try { ctx.layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* missing: refuseNoLayout refuses the judged acts */ }
// Every git this guard runs: fsmonitor off, no optional locks (hook-prelude.mts gitSafe, audit 2026-10-20 H2) - the same two
// inline when the prelude is absent, since a protective read must not skip git or run a repository's own program.
ctx.gitSafe = ((() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe; } catch { return (argv, opts = {}) => ['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } }]; } }) as () => GitSafe)();

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
let envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts') as unknown as Prelude);
    envOf = prelude.envOf;
    off = prelude.standDown('guard-ungated-commit');
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}
ctx.envOf = envOf;
try {
  ctx.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // unparseable stdin - don't block
}
if (!ctx.payload || typeof ctx.payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = prelude().cursorStandDown(ctx.payload, ENTRY_FILE); } catch { /* no prelude: run */ }
if (cursorOff) process.exit(0);

// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  const w = process.stderr.write.bind(process.stderr) as unknown as WriteFn;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
  const exit = process.exit.bind(process);
  process.exit = ((code) => {
    if (code === 2 || global.BLOCK_VERDICT) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: ctx.payload.hook_event_name || ctx.payload.tool_name || '',
          tool: ctx.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: ctx.payload.agent_id || null,
          tool_use_id: ctx.payload.tool_use_id || null,
          reason: (global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0]?.slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return prelude().verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  }) as typeof process.exit;
})();
// A commit or push whose git read its timeout cut off is refused with a retry that names the act (GIT_TIMEOUT_BLOCK,
// gitTimeoutPublishBlock); any other failure returns.
function refuseTimedOut(e: unknown, input: Payload, publishVerb?: string, ctx?: UngatedCommitContext) {
  if (!gitTimedOut(e)) return;
  if (publishVerb) blockCall(input, 'route', gitTimeoutPublishBlock(publishVerb), GIT_TIMEOUT_PUBLISH_ROUTE);
  const spent = ctx && budgetSpent(ctx);
  if (spent) blockCall(input, 'route', spent.text, spent.route);
  blockCall(input, 'route', GIT_TIMEOUT_BLOCK, GIT_TIMEOUT_ROUTE);
}
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: string) {
  let code = 2;
  try { const p = prelude(); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-ungated-commit', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
// shell-writes.mts is the one home of reading a shell command (2.1.6 re-verify 3 R3-M3, R3-M4): its walker finds each git
// call as a COMMAND WORD - past assignments, keywords and wrappers - and walks the call's options word by word. The regex
// family this guard kept here matched the options instead, and a run of them backtracked: `git` + 36 x ' -c' +
// '; git push' took 67s. A `git` in another command's arguments (`echo git push`) is no call (R3-m7), and a heredoc
// body or a quoted span is data, never a call. The guard ships beside the module.
// A missing shell-writes.mts (only on a broken install): this guard has no reader, so it reads the raw text alone. A
// command that can break something it cannot undo goes to the user's permission prompt with that harm named and an
// honest recommendation; every other command runs as before. Never a block, and never a prompt for a command that is
// safe: the guard is there to help the task along, not to stall it (the user's ruling, 2026-11-19, on the hooks
// audit's Q6 - a block stalled an auto-run and the repair, which runs through the shell).
function askUnread(command: string, judge: (command: string) => { why: string, advice: string } | null)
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
    for (i++; i < w.length && (w[i] as string).startsWith('-'); i += /^-[Cc]$/.test((w[i] as string)) ? 2 : 1);
    return i < w.length ? { verb: w[i], rest: w.slice(i + 1) } : null;
};
ctx.segmentsOf = segmentsOf;
ctx.nativePath = null;
try { ({ nativePath: ctx.nativePath } = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* asked about just below */ }
if (!ctx.nativePath) askUnread(String((ctx.payload.tool_input || {}).command || ''), (...a) => COMMIT_HARM(ctx, ...a));
entryRun1(ctx);
// The ask for a forge call the lexicon cannot read: the user decides whether it publishes. Where nobody can answer an ask
// (hook-prelude.mts canAsk: dontAsk, bypassPermissions, print mode, an unattended run, Cursor, no prelude) it is a deny naming the act.
function forgeAsk(r: AskMatch) {
  let nobody = true;
  try { nobody = !prelude().canAsk(ctx.payload); } catch { nobody = true; }
  const what = String(r.act || '').slice(0, 200);
  const fix = `If it merges, pushes or releases, run habits-commit-checkpoint's publish half first; if it\n` +
    `does not, add its verb to <data root>/forge-lexicon.json.`;
  if (nobody) {
    blockCall(ctx.payload, 'critical', `Blocked: ${what} - a forge call the stack cannot classify (${r.why}), and no prompt can show here to\n` +
      `confirm it publishes nothing. ${fix}`);
  }
  // The prompt is the helper's own (its label, its recommendation, the fix for the model on a decline); the sentence is ours.
  blockCall(ctx.payload, 'critical', `Blocked: ${what} - a forge call the stack cannot classify (${r.why}); approve only if it merges, pushes and ` +
    `releases nothing, since a publish needs the checkpoint's receipt.\n${fix}`);
}
// A release the call makes itself ('gh release create'): judged by the act alone, as a pull request is.
const releaseAct = ctx.createsRelease;
if (!ctx.commitMatch && !ctx.publishMatch && !ctx.createsPr && !releaseAct) { if (ctx.askMatch) forgeAsk(ctx.askMatch); process.exit(0); }

entryRun2(ctx);

entryRun3(ctx);

// Opening a pull request where the user's message refused one: judged by the act alone, with or without a push in it.
if (ctx.createsPr) {
  let refused = true;
  try { refused = prRefusedLast(ctx); } catch (e) { refuseTimedOut(e, ctx.payload, ctx.createsPr.act, ctx); }
  if (refused) {
    blockCall(ctx.payload, 'route', `Blocked: ${ctx.createsPr.act} - the user's message refuses the pull request, so none is opened. A push that message asks for still passes. Ask with AskUserQuestion, the recommended option first: 'Open the PR (Recommended)'.`,
      'leave the pull request unopened, or ask the user');
  }
  if (!ctx.commitMatch && !ctx.publishMatch && !releaseAct) { if (ctx.askMatch) forgeAsk(ctx.askMatch); process.exit(0); }
}
if (releaseAct) {
  let refused = true;
  try { refused = pushRefused(ctx, ['release']); } catch (e) { refuseTimedOut(e, ctx.payload, releaseAct, ctx); }
  if (refused) {
    blockCall(ctx.payload, 'route', `Blocked: ${releaseAct} - the user's latest word on a release refuses it, so none is made. Ask with AskUserQuestion, the recommended option first: 'Release now (Recommended)'.`,
      'leave the release unmade, or ask the user');
  }
}
if (!ctx.commitMatch && !ctx.publishMatch) { if (ctx.askMatch) forgeAsk(ctx.askMatch); process.exit(0); }

// The newest message against a commit: the path it leaves out that the commit takes in, else a refusal of the commit (the
// `refusals` reading, newestTurnBars). '' where neither bars it.
function newestBar(refusals: boolean): string {
  let left = '';
  if (!newestTurnBars(transcriptScan(ctx), (excluded) => (left = takenExcluded(ctx, excluded)) !== '', refusals) && !(refusals && commitHeld(ctx))) return '';
  return left ? leftOutText(left) : 'Blocked: git commit - the user\'s latest message refuses this commit, so the gate receipt does not open it. Ask with AskUserQuestion, the recommended option first: \'Commit now (Recommended)\'.\n';
}
const leftOutText = (left: string) => `Blocked: git commit - a message of the user leaves a path out of the commit, and this commit takes in ${left === '(unlisted)'
  ? 'a file list the gate cannot read. Run one plain `git add` and one commit per call, naming the paths literally'
  : `${left}. Commit without it, naming the paths literally`}.\n`;
function refuseBarred(bar: string): void {
  if (bar) blockCall(ctx.payload, 'route', bar, 'commit what the latest message asks for, or ask the user');
}
// The same bar for a receipt about to pass a large commit: a read that fails refuses, never an exit the command runs past.
function newestBarOrRefuse(): string {
  try { return newestBar(true); } catch (e) {
    refuseTimedOut(e, ctx.payload, undefined, ctx);
    return 'Blocked: git commit - the latest message could not be held against this commit (git failed). Run the commit again.\n';
  }
}
// An atomic write-receipt-then-act command carries its own receipt: the gate file is
// written (with a VERIFIED/WAIVED line in the same command text) before git runs. Blocking
// it would reject the receipt discipline this gate exists to enforce (measured: the
// write+act+clear-in-one-call shape is the corpus's dominant conforming pattern).
// All matches are bound to the segment BEFORE the act (a commit message merely mentioning
// COMMIT-GATE VERIFIED is not a receipt), and the receipt must be WRITTEN, not merely
// mentioned: requiring the words anywhere in that text let a single
// `echo "... VERIFIED ... authorized: ..." > notes.txt` satisfy the gate on a real dirty tree
// (reproduced). The redirect/tee/printf/cat has to target a path ending in state/approvals/<NAME>, or the pre-2.8.0
// flow/<NAME> a 2.7.0 skill copy names.
function carriesOwnReceipt(name: string, upto: number) {
  const pre = ctx.command.slice(0, upto);
  if (!pre.includes(name)) return null;
  const writes = new RegExp(`(?:>>?|\\btee\\s+(?:-a\\s+)?|\\bprintf\\b[^>]*>>?|\\bcat\\s*>>?)\\s*["']?(\\S*(?:state\\/approvals|flow)\\/${name})\\b`);
  if (!writes.test(pre)) return null;
  // ...and it answers to the SAME contract as the file. Judging the atomic shape more leniently
  // made it the cheapest way to skip every clause below: one printf and the gate was satisfied.
  const j = judgeReceipt(ctx, pre, receiptOpts(ctx, name));
  return (j.waived || j.verified) && !j.problem ? j : null;
}

// The wip push check (wip-push-gate design, 2026-12-12): a push whose commits hold a subject opening `wip:` is refused when its
// destination is not a wip/ branch, receipt or not. It reads each literal `git push` of the command with git's own range
// (the commits the remote lacks), and a history mover or branch maker chained ahead of a push that names a wip branch is
// refused too, since the push is judged before the command runs. The words come from the command's text, so every git read
// is an argv spawn with `--end-of-options` after the pseudo-options, never a shell string. A git read that fails refuses the push;
// a missing helper file reads nothing.
function refuseWipPush(): void {
  let wip: typeof import('./guard-ungated-commit-wip.mts');
  let consts: typeof import('./guard-ungated-commit-wip-constants.mts');
  try {
    wip = require('./guard-ungated-commit-wip.mts') as typeof wip;
    consts = require('./guard-ungated-commit-wip-constants.mts') as typeof consts;
  } catch { return; }
  const unread = (e: unknown): never => {
    refuseTimedOut(e, ctx.payload, PUBLISH_VERB.push);
    blockCall(ctx.payload, 'route', consts.WIP_UNREAD_TEXT, consts.WIP_UNREAD_ROUTE);
    throw e;
  };
  for (const push of ctx.calls.filter((c) => c.sub === 'push' && !c.opaque)) {
    if (pushDry(push.argv || [])) continue;
    const before = ctx.calls.filter((c) => c.at < push.at);
    // One refusal for every chained mover: the push is judged before the command runs, so it cannot read what the mover brings in.
    const refuseMover = (mover: { sub: string | null }, why: string): void => {
      global.BLOCK_DETAIL = { branch: consts.WIP_MOVER_BRANCH };
      blockCall(ctx.payload, 'route',
        `Blocked: git push - the git ${mover.sub} before it in this command ${why}, and this hook judges the push as the repository stands before the command runs, so it cannot read what the ${mover.sub} brings in.`,
        `run the git ${mover.sub} alone, then push in its own command, so the push reads what the move brought in`);
    };
    for (const mover of before) {
      const makes = HISTORY_MOVER.has(mover.sub) || consts.REF_MOVERS.includes(String(mover.sub)) || consts.BRANCH_MAKERS.includes(String(mover.sub));
      if (makes && wip.moverNamesWip(mover.argv || [])) refuseMover(mover, 'names a wip branch');
    }
    const cwd = ctx.callDir(push);
    const run = (args: string[]) => execFileSync(...ctx.gitSafe(args, { cwd, timeout: gitTimeout(), maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8').trim();
    // A rev-parse that finds nothing exits 1 with no output; any other failure is unread.
    const resolves = (rev: string): boolean => {
      try { return run(['rev-parse', '--verify', '--quiet', '--end-of-options', rev]).length > 0; }
      catch (e) { if ((e as { status?: number }).status === 1) return false; return unread(e); }
    };
    const lines = (args: string[]): string[] => { try { return run(args).split('\n').filter((l) => l !== ''); } catch (e) { return unread(e); } };
    let branch = '';
    try { branch = run(['rev-parse', '--abbrev-ref', 'HEAD']); } catch (e) { unread(e); }
    let upstream = '';
    try { upstream = run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']); } catch (e) { if (gitTimedOut(e)) unread(e); }
    const remotes = lines(['remote']);
    const named = wip.pushPositionals(push.argv || [])[0];
    // A positional remote wins over --repo (git's own rule); with neither, the upstream's remote.
    const remote = (named !== undefined && remotes.includes(named) ? named : wip.repoFlagValue(push.argv || []) ?? remotes.find((r) => upstream.startsWith(`${r}/`))) ?? 'origin';
    const upBranch = upstream.startsWith(`${remote}/`) ? upstream.slice(remote.length + 1) : null;
    // A switch or checkout that moves HEAD ahead of the push: refused when HEAD starts on a wip/ branch, or when the branch it moves to holds a wip: commit.
    for (const mover of before.filter((c) => wip.movesHead(c.sub, c.argv || [], wip.isWipBranch(branch)))) {
      let carries = wip.isWipBranch(branch);
      let target = wip.headTarget(mover.argv || []);
      // `-` and `@{-N}` name an earlier branch: git says which, before the command runs; no such branch means the switch fails and moves nothing.
      const previous = wip.previousBranchRef(target);
      if (!carries && previous !== null) {
        try { target = run(['rev-parse', '--abbrev-ref', previous]); } catch (e) { if (gitTimedOut(e)) unread(e); target = null; }
      }
      // a move back to a wip/ branch carries its own commits, wherever the push then sends HEAD
      if (!carries && target !== null && wip.isWipBranch(target)) carries = true;
      if (!carries && target !== null && resolves(`refs/heads/${target}`)) {
        let up = '';
        try { up = run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${target}@{u}`]); } catch (e) { if (gitTimedOut(e)) unread(e); }
        // an upstream that is a local branch has no remote-tracking ref: the remote's branch of the name stands in, else the commits no remote holds
        const base = [up !== '' ? `refs/remotes/${up}` : '', `refs/remotes/${remote}/${target}`].filter((ref) => ref !== '').find((ref) => resolves(ref));
        const range = base !== undefined
          ? ['log', '--format=%s', '--end-of-options', `${base}..refs/heads/${target}`]
          : ['log', '--format=%s', '--not', '--exclude=*/wip/*', '--remotes', '--not', '--end-of-options', `refs/heads/${target}`];
        carries = wip.wipOntoNonWip([{ dst: target, subjects: lines(range) }]) !== null;
      }
      if (carries) refuseMover(mover, 'moves HEAD');
    }
    const found = wip.pushTargets(push.argv || [], branch, upBranch, remotes);
    const refs = found.kind === 'all' ? lines(['for-each-ref', '--format=%(refname:short)', 'refs/heads']).map((name) => ({ src: name, dst: name })) : found.targets;
    const targets: Array<{ dst: string, subjects: string[] }> = [];
    for (const { src, dst } of refs) {
      if (src !== 'HEAD' && resolves(`refs/tags/${src}`)) continue;
      // a branch an earlier call of the command makes does not exist yet: it starts at HEAD
      let from = src;
      if (!resolves(`${src}^{commit}`)) {
        if (before.length === 0) unread(new Error(`the pushed source ${src} does not resolve`));
        from = 'HEAD';
      }
      const range = resolves(`refs/remotes/${remote}/${dst}`)
        ? ['log', '--format=%s', '--end-of-options', `refs/remotes/${remote}/${dst}..${from}`]
        : ['log', '--format=%s', '--not', '--exclude=*/wip/*', '--remotes', '--not', '--end-of-options', from];
      targets.push({ dst, subjects: lines(range) });
    }
    const hit = wip.wipOntoNonWip(targets);
    if (hit) {
      global.BLOCK_DETAIL = { branch: consts.WIP_ONTO_BRANCH };
      blockCall(ctx.payload, 'route', wip.wipOntoText(hit), consts.WIP_ONTO_ROUTE);
    }
  }
}
// A copy of the gate with no layout.mts beside it is a broken install: it cannot find a receipt, a ledger or a history record, so
// each act it judges is refused with the fix. Called before the first receiptRead, receiptWrite, historyRecord or
// trivialLedger, since their throw is uncaught and exits 1, which lets the act through. It runs ahead of the scratch-commit exit
// (entryRun7: a detached HEAD under the temp dir, in a checkout other than the project's), so on a broken install a scratch
// commit is refused too - the gate cannot tell a scratch run from a real checkout without the layout, and says to update.
// Order on a publish: the wip refusal (`refuseWipPush`) runs before this one, so a push that is both a wip push onto a non-wip branch and
// judged by a broken install is refused with the wip reason first; both refuse, and the update route follows on the next try.
function refuseNoLayout(): void {
  if (ctx.layout) return;
  global.BLOCK_DETAIL = { branch: LAYOUT_MISSING_BRANCH };
  blockCall(ctx.payload, 'route', LAYOUT_MISSING_TEXT, LAYOUT_MISSING_ROUTE);
}
if (ctx.publishMatch) {
  // The denial names the VERB that made the act a publish, never a slice of the command (B7, session audit 2026-11-27): a
  // slice carried a substitution's text and, once, a credential in a remote URL.
  const act = publishVerb(ctx, ctx.publishMatch);
  const isGitPush = ctx.publishMatch.git;
  if (isGitPush && !ctx.publishMatch.hidden) refuseWipPush();
  entryRun4(ctx, isGitPush, act);
  // After entryRun4 sets ctx.gated: a push dry run or one with nothing ahead is not gated and passes as before.
  if (ctx.gated) refuseNoLayout();
  // A git read the budget cut off refuses the push with a retry: an uncaught throw here exits 1, and the push runs.
  try { if (ctx.gated && !carriesOwnReceipt('PUSH-GATE', ctx.publishMatch.index)) ctx.pushReceiptRead = readReceipt(ctx, 'PUSH-GATE', sessionStartMs(ctx)); } catch (e) { refuseTimedOut(e, ctx.payload, ctx.shown); throw e; }
  if (ctx.pushReceiptRead) {
    const r = ctx.pushReceiptRead;
    if (!((r.waived || r.verified) && !r.problem)) {
      blockCall(ctx.payload, 'route',
        (r.stale
          ? `Blocked: ${ctx.shown} - the publish receipt at ${r.gate} is older than 2h or was written before this session began, and is treated as absent (a stale receipt from an earlier round did not review THIS push).\n`
          : r.problem
            ? `Blocked: ${ctx.shown} - the publish receipt at ${r.gate} does not hold: ${r.problem}.\n`
            : `Blocked: ${ctx.shown} without the publish gate receipt.\n`) +
          (PREPARED_PR.test(transcriptScan(ctx).typedRaw.findLast((t) => !t.notice)?.text || '') ? `The latest message: ${PREPARE_HINT}.\n` : '') +
          `A publish leaves this machine for good. Run habits-commit-checkpoint's publish half (load it): say what goes to\n` +
          `which branch, get the user's answer, then write ${r.write} with the skill's scripts/receipt.js (\`push\`) - it\n` +
          `fills head: and spec: from git:\n` +
          `  VERIFIED <what is being published>\n` +
          `  authorized: "<the user's words asking for THIS publish, verbatim>"  (in English, or answered: <the label they picked>)\n` +
          `  live-probe: <what you ran, or NOT RUN - <reason>>   scope: <workspace, or the projects - when it spans several>\n` +
          `The quote carries a publish verb and is never an option label this run wrote. A waiver is WAIVED - "<their\n` +
          `words>" or WAIVED - answered: <the label they picked>. Never fabricate either; retry, and clear the file once it\n` +
          `lands. A remote already gated (branch protection) can turn this half off: guard-ungated-commit:push in ALFRED_CODE_HOOKS_OFF.`,
        `run habits-commit-checkpoint's publish half, write ${r.write} with its scripts/receipt.js (push), then retry the publish`,
      );
    }
  }
  entryRun5(ctx, act);
  // A receipt quotes the message that asked: a later no of the user still stands against it. A read that fails refuses.
  if (ctx.gated) {
    let refused = true;
    try {
      const forge = isGitPush || ctx.publishMatch.opens ? undefined : ctx.publishMatch.forge;
      const calls = ctx.calls.filter((c) => c.sub === 'push');
      // a push the reader could not parse: every act of a push counts against it
      const unparsed = isGitPush && !ctx.isMcpCall && (!!ctx.publishMatch.hidden || !ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0);
      refused = pushRefused(ctx, callActs({ pushes: unparsed ? null : calls.map((c) => c.argv || []),
        merges: ctx.merges.length > 0, forgeMerge: !!forge && forge.concept === ctx.forgeLib?.CONCEPTS.MERGE }));
    } catch (e) { refuseTimedOut(e, ctx.payload, act, ctx); }
    if (refused) {
      blockCall(ctx.payload, 'route', `Blocked: ${ctx.shown} - the user's latest word on the push refuses it, so no earlier yes opens it. Ask with AskUserQuestion, the recommended option first: 'Push now (Recommended)'.`,
        'ask the user, and publish on their yes');
    }
  }
  for (const { m, at, shown: mergeAct } of ctx.merges) {
    let text = ctx.command.slice(0, at);
    try { text += `\n${fs.readFileSync(receiptRead(ctx, 'PUSH-GATE'), 'utf8')}`; } catch { /* no file: the atomic receipt alone */ }
    const receiptHead = (/^\s*head:[^\n]*?\b([0-9a-f]{7,64})\b/im.exec(text) || [])[1];
    if (!receiptHead) continue; // a waiver reviewed nothing to compare
    // R015's reviews (2026-11-05): the merge is judged on the repository and its remote as they stand BEFORE the command
    // runs, so only a merge nothing runs ahead of is judged - six reviews broke every reading of what runs first (a push's
    // join, remote, refspec and sources, a pull, reset, checkout or config write, an exported HOME, a function, a carried
    // script, an expansion), so anything before or beside it refuses the pair, and the denial names it.
    const first = ctx.isMcpCall ? null : runsFirst(ctx, (at as number));
    if (first) {
      blockCall(ctx.payload, 'route', `Blocked: ${mergeAct} - ${first}.\nThis hook judges a merge on the repository and its remote as they stand before the command runs, so it judges only a merge that runs first: run what comes before it on its own, then the merge in its own call.`,
        'run what comes before the merge on its own, then the merge in its own call');
    }
    let unseen: string | null | undefined = null;
    try { unseen = ctx.forgeLib?.unseenHead({ cwd: ctx.root, change: m.change, sha: m.head, branch: m.branch, receiptHead }); } catch { unseen = null; }
    if (unseen) {
      blockCall(ctx.payload, 'route', `Blocked: ${mergeAct} - ${unseen}.\n` +
        'The publish receipt reviewed a different tree than the one this merge lands; the checkpoint\'s publish half reviews the change as it stands.',
        'run habits-commit-checkpoint\'s publish half on the tree this merge lands, then retry the merge');
    }
  }
}

// --- the COMMIT gate ----------------------------------------------------------------------
if (!ctx.commitMatch) { if (ctx.askMatch) forgeAsk(ctx.askMatch); process.exit(0); }
// A commit dry run has no commitMatch and left above; every commit that gets here is judged.
refuseNoLayout();

// --- staged-diff scan: facts a verifier misses and a formatter never sees ------------------------
// Conflict markers, a debugger, a focused test, a credential-shaped literal and a hidden character
// (hidden-chars.mts beside this hook, the lint's own class) on an ADDED line of what THIS act commits. It runs before the trivial-diff exemption and before every commit-gate
// receipt - the review receipt is a different claim. A hit has a route, so at the default guard level the scan denies and no
// prompt comes; at level `high` it asks each time. A hit meant to land is the user's own commit.
// What the act commits: the index; plus the unstaged
// tracked changes under `commit -a` or a chained `git add` (nothing is staged yet when this hook
// runs); plus the untracked files that add takes in. A commit NAMING paths commits their working
// tree against HEAD - alone under `--only` (the default), on top of the index under `--include`.
// At most 2MB of text is read: a binary file and a single file past the cap are skipped (their
// text is never read), and past the total the scan stops adding text but keeps every hit it found.
// The two shapes are COPIES of guard-secret-value-words.mts, pinned by meta/shared-rules.json
// (credential-literal-shapes, credential-literal-pem). No g flag.
const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
ctx.SECRET_SHAPE = SECRET_SHAPE;
const PEM_PRIVATE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
ctx.PEM_PRIVATE = PEM_PRIVATE;
entryRun6(ctx);
{
  const found = stagedFindings(ctx);
  if (found.length) {
    global.BLOCK_DETAIL = { branch: 'staged-scan', count: found.length };
    blockCall(ctx.payload, 'route',
      `Blocked: the commit adds what must never land -\n${found.slice(0, 15).map((f) => `  ${f.file}:${f.line} - ${f.hit}`).join('\n')}\n` +
      (found.length > 15 ? `  ... and ${found.length - 15} more\n` : '') +
      `Remove it and stage again. This is a fact check on the diff, separate from the commit-gate receipt,\n` +
      `which does not open it.\n` +
      `If a hit is meant to land (a test fixture, a documented sample), the user decides - they run the commit themselves.`,
      'remove the flagged lines, stage again, then commit',
    );
  }
}
// A receipt the command writes itself passes a large commit after the bar is measured; a small one needs its proven word.
let carried: ReturnType<typeof carriesOwnReceipt> = null;
try { carried = carriesOwnReceipt('COMMIT-GATE', (ctx.commitMatch as CommitMatch).index); } catch (e) { refuseTimedOut(e, ctx.payload, undefined, ctx); throw e; }
entryRun7(ctx);
// Trivial-diff exemption: total churn across this session's change - this commit plus what the session's
// earlier trivial commits took in (barSet, above; the whole uncommitted tree when no session start can be read).
// A chained `git add && git commit` stages mid-command, so the commit's set reads the add's own paths.
// <= 2 files and <= 15 changed lines is the typo/one-line class; anything bigger gates.
// Untracked files the commit takes in count too: `git diff HEAD` never lists them, so a feature landing in NEW
// files only (`git add -A && git commit`) read as 'nothing to commit' and passed ungated
// (reproduced: three 40-line new files, exit 0). An untracked file is one row and its line
// count is its churn - the same arithmetic a staged add gets.
let measured = false;
try {
  // docs and state files alone need no word - but not where the latest message leaves one of them out
  const empty = entryRun8(ctx);
  measured = true;
  if (empty) { refuseBarred(newestBar(!!carried)); process.exit(0); }
  if (ctx.files <= 2 && ctx.lines <= 15) {
    let left = '';   // a file this commit takes in that the latest message leaves out
    const takesExcluded = (excluded: string[]) => (left = takenExcluded(ctx, excluded)) !== '';
    if (!trivialConsent(transcriptScan(ctx), takesExcluded) || commitHeld(ctx)) {
      // The receipt route: an earlier message asked for these commits, and the receipt quoting it is judged as a large
      // commit's is. A covered commit records no trivial row. Anything short of a clean pass falls to the refusal.
      let problem = '';
      try {
        const file = carried ? null : readReceipt(ctx, 'COMMIT-GATE', sessionStartMs(ctx));
        const c = carried || file!;
        const where = file ? `at ${file.gate}` : 'this command writes';
        if (c.waived || c.verified) {
          // a word no message holds is named first: the large path's own reason for it is not this route's
          const unproven = c.quote || c.answered ? unprovenWord(ctx, c) : '';
          if (unproven) problem = `The gate receipt ${where} does not open a small commit: ${unproven}.\n`;
          else if (c.problem) problem = `The gate receipt ${where} does not hold: ${c.problem}.\n`;
          else {
            const shut = receiptMayOpen(transcriptScan(ctx), takesExcluded, holdsWord(ctx, c), c.quote) || (commitHeld(ctx) ? 'a later no on this commit stands' : '');
            if (!shut) process.exit(0);
            problem = `The gate receipt ${where} does not open a small commit: ${shut}. Where the user has asked again since, quote enough of the newest message that asks for the commit to tell it from an earlier one.\n`;
          }
        } else if (c.problem) problem = `The gate receipt ${where} does not hold: ${c.problem}.\n`;
      } catch (e) { refuseTimedOut(e, ctx.payload, undefined, ctx); }
      blockCall(ctx.payload, 'route',
        (left ? leftOutText(left) : '') +
        'Blocked: git commit - no word from the user asks for this commit since the user\'s latest message. A small change skips the gate receipt, not the user\'s consent.\n' +
          'Ask the user with AskUserQuestion, the recommended option first: \'Commit now (Recommended)\' - or, where an earlier message of the user asked for these commits, write the COMMIT-GATE receipt quoting it. A typed \'commit it\' or a picked \'Commit now\' lets it through; an answered commit ask counts only when it comes after the latest message. ' +
          'The gate reads English only: a word in another language gives no consent, so ask with English labels.\n' + problem,
        'ask the user with AskUserQuestion, the recommended option first: Commit now (Recommended), then commit once they pick it - or, where an earlier message of the user asked for these commits, write the COMMIT-GATE receipt quoting it');
    }
    if (!carried) recordTrivial(ctx, ctx.set); // a receipt the command writes covers the commit
    process.exit(0);
  }
} catch (e) {
  // A receipt the command writes, on a commit that could not be measured, is judged as a large commit's: only the newest
  // message stands against it, and a read of it that fails refuses.
  if (carried && !measured) {
    refuseBarred(newestBarOrRefuse());
    process.exit(0);
  }
  refuseTimedOut(e, ctx.payload, undefined, ctx);
  // Outside a repository there is nothing to measure or to gate. Inside one, a failed measure (an unborn HEAD is measured against
  // the empty tree, so only a failure of that too reaches here; the trivial ledger's own git read rethrows a failure to here as well) refuses the commit as unmeasured - a first commit is normal work,
  // and a failure path that let it through would leave it ungated.
  if (!ctx.gitTop) process.exit(0);
  blockCall(ctx.payload, 'route',
    'Blocked: git commit - the change this commit takes in could not be measured here - git failed (reading the staged change or the session\'s earlier trivial commits), so it is gated as a large one.\n' +
      'Write the gate receipt for it (run the checkpoint, habits-commit-checkpoint, then scripts/receipt.js commit), or ask the user to run the commit themselves.',
    'run the checkpoint (habits-commit-checkpoint) and write the receipt with scripts/receipt.js commit');
}
if (carried) { refuseBarred(newestBarOrRefuse()); process.exit(0); }
try { ctx.c = readReceipt(ctx, 'COMMIT-GATE', sessionStartMs(ctx)); } catch (e) {
  refuseTimedOut(e, ctx.payload, undefined, ctx);
  throw e;
}
// a receipt that holds still answers to the newest message
if ((ctx.c.waived || ctx.c.verified) && !ctx.c.problem) refuseBarred(newestBarOrRefuse());
entryRun9(ctx);
// Card item 6 (a field session: 11 blocks in 18 minutes, the commit retried instead of the review): from this session's second
// identical block on, the first line and the one next step - never the whole explanation again.
if (sameBlockSeen(ctx, ctx.head)) {
  const next = ctx.c.next || (ctx.c.stale ? 'run the checkpoint again and write a fresh receipt with scripts/receipt.js commit - the old one is ignored'
    : ctx.c.problem ? 'fix what the receipt line above names, then write it again with scripts/receipt.js commit'
      : 'run the checkpoint (habits-commit-checkpoint) and write the receipt with scripts/receipt.js commit');
  blockCall(ctx.payload, 'route', `${ctx.head}\nThis is the same refusal as before - running the commit again changes nothing. The one next step: ${next}.`, next);
}
blockCall(ctx.payload, 'route',
  `${ctx.head}\n` +
    `Run the checkpoint first (load habits-commit-checkpoint): the formatter, then task-verify-code or review-code, plus review-security\n` +
    `on auth, crypto, secrets, payment or data-access paths. Then write ${ctx.c.write} with the skill's scripts/receipt.js\n` +
    `(\`commit\`) - it fills head:, spec: and the counts from git:\n` +
    `  VERIFIED <what was reviewed, one phrase>\n` +
    `  authorized: "<the user's words asking for THIS commit, verbatim>"  (in English, or answered: <the label they picked>)\n` +
    `  live-probe: <what you ran, or NOT RUN - <reason>>\n` +
    `  format: <the formatter check> - clean over <N> staged files\n` +
    `  findings: <the review's Findings field - a count by severity, or none>\n` +
    `The quote carries a commit verb and is never an option label this run wrote. A waiver is WAIVED - "<their words>"\n` +
    `or WAIVED - answered: <the label they picked>; 'commit it' is no waiver. Never fabricate either, never split a change\n` +
    `to slip under the trivial bar, and clear the file after the batch's last commit (one receipt covers commits taking in\n` +
    `only the files its spec: names).`,
  `run the checkpoint (habits-commit-checkpoint), write ${ctx.c.write} with its scripts/receipt.js (commit), then commit again`,
);
}
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
