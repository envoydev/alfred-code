// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// THE SHELL-GUARD DISPATCHER. A Bash or PowerShell call used to spawn one node process per shell guard, and on a Windows
// guest a bare node start alone costs ~90-130ms, so one call paid 350-410ms in parallel (measured). This hook is the ONE
// process for all of them: it runs each guard IN-PROCESS and answers the way Claude Code merges the same guards wired as
// separate hooks.
//
// Each guard stays exactly what it was: its own thin entry, its own gates and its own tests, which spawn it standalone.
// `runGuard` gives it the process it expects - its `<guard>-command.mts` imported afresh with `process.argv[1]` set to its
// entry, so its IS_MAIN block runs, and its `ran` promise awaited (a plain script with no such module beside it is
// compiled from its source instead), the payload on fd 0, `process.exit` ending it where it stands, its stdout and stderr
// captured, and argv, env, exit code and its ledger detail (`global.BLOCK_DETAIL`) put back afterwards - so no guard
// carries a second code path to drift.
// Every gate therefore still runs PER GUARD, and so does the ledger: a guard that blocks writes its
// own hook-blocks row under its own name.
//
// The merge (code.claude.com/docs/en/hooks, PreToolUse decision control; measured on CLI 2.1.283
// with separate probe hooks): any block blocks - an exit 2, whose message is its stderr, or a JSON
// `permissionDecision: deny`. Separate hooks showed the model ONE blocking reason, picked
// non-deterministically; here every blocking guard's reason reaches it, in GUARDS order - except after a
// PROTECTIVE guard's deny (force-push, rm, secret, web command; an exit 2 or a JSON deny - an ask does not end the run, so every later guard
// judges the call and the one prompt names every harm), which is answered at once: the guards run one after
// another, so a later one stalling past the budget would drop it - a timed-out command hook has its output discarded
// (code.claude.com/docs/en/hooks, 'Timeouts'). This hook carries `onFailure: "block"` (scripts/install/settings-hook-table.mts
// BLOCK_ON_FAILURE), so the call is then refused with the timeout notice and the guard's reason is lost; where the host
// drops that key, a timed-out PreToolUse hook 'doesn't block the tool call' and the call goes through the normal
// permission flow. The deny-on-timeout of the agent-sdk page is the SDK callback family. So the protective ones run first
// (RUN_ORDER). Context
// (`additionalContext`) is joined with a newline and delivered even beside a block, as separate
// hooks' was; `updatedInput` (a guard's rewrite of the command) applies only when nothing blocks, and every
// guard judged the same command: the one written, or the dispatcher's own zsh fix of it (ownChecks). A guard that throws or
// exits non-zero without JSON asks where `unjudged` (shell-guards-merge.mts) says its answer cannot be lost, a PROTECTIVE one
// always. Any other fails open for ITSELF - the others' verdicts stand - and the user gets the same notice a separate
// hook's failure gave (a `systemMessage`, never seen by the model).
//
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them; each guard runs its own.
// The dispatcher's one is GATE 2 for itself: a project that wires the copied dispatcher (the hooks
// copy route) is judged by that copy, so the plugin's steps aside - yieldToCopiedTwin('shell-guards').
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTECTIVE, globals, runGuard } from './shell-guards-runner.mts';
import type { Combined, LedgerFields, OwnChecks, Payload, Prelude, WiringRow } from './shell-guards-types.mts';
import { SELF } from './shell-guards-base.mts';
import { ownChecks } from './shell-guards-checks.mts';
import { combine, isDenied, lateRefusal, ledgerRow, refuses, unjudged } from './shell-guards-merge.mts';
import { runnerResults } from './shell-guards-runner-line.mts';
export { SELF } from './shell-guards-base.mts';
export { PROTECTIVE, trustedCacheEntry, runGuard } from './shell-guards-runner.mts';
export { parseOut, blockResult, unjudged, isDenied, lateRefusal, combine } from './shell-guards-merge.mts';
export { BACKGROUND_NOTE, MONITOR_NOTE, ownChecks } from './shell-guards-checks.mts';
export { pollLoopIn } from './shell-guards-wait.mts';

const ENTRY_FILE = fileURLToPath(new URL('./shell-guards.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// The guards a shell call runs, in the manifest's order. A guard joins when its verdict is a
// function of the payload and the files it reads - true of all eleven, docs-session's and
// preferences-session's state files and the post-compaction hold's marker included. instrument-tool-usage is not here: it is wired on every tool (`.*`), so it would fire
// for Bash as well.
export const GUARDS = [
    'guard-protected-force-push',
    'guard-catastrophic-rm',
    'guard-read-whole-file',
    'guard-secret-value',
    'guard-web-command',
    'guard-ungated-commit',
    'guard-fresh-session-start',
    'guard-config-protection',
    'guard-cross-project-write',
    'docs-session',
    'preferences-session',
];
export const MATCHER = 'Bash|PowerShell|Monitor';
// Half of the row's own limit (10s per guard, scripts/install/settings-hook-table.mts): past it, counted from the process
// start, no further guard runs and the call is refused (shell-guards-merge.mts lateRefusal).
export const DEADLINE_MS = 5000 * GUARDS.length;
// The order the guards RUN in: the protective ones first, so a guard stalling past the budget can never drop their
// verdict (the secret guard ran after the read guard - the 2.1.5 hooks review), the rest in the manifest's order.
// The answer still lists every message in GUARDS order.
export const RUN_ORDER = [...GUARDS.filter((g) => PROTECTIVE.has(g)), ...GUARDS.filter((g) => !PROTECTIVE.has(g))];

// ---- the wiring ---------------------------------------------------------------------------------
// The manifest keeps one `<guard>.js::Bash|PowerShell|Monitor` row per guard (the shell route: shell-writes.mts SHELL_TOOLS) - that is the catalog the walk
// selects from and the csv names. Both generators (the core entry's hooks block and the copy route's
// settings.json) fold those rows into ONE dispatcher row, at the place of the first. The copy route
// passes `listGuards`: a strict subset is named in the wiring's args, so a guard the selection left
// out is not run by the dispatcher even while an older install's copy of its file is still on disk.
export function wiringRows(rows: Array<string | WiringRow>, { listGuards = false }: { listGuards?: boolean } = {}): string[]
{
    const out: string[] = [];
    const picked = new Set<string>();
    let at = -1;
    for (const row of rows || [])
    {
        const fields: WiringRow = typeof row === 'string' ? {} : row;
        const [file = '', matcher = '', args = ''] = String(fields.file ?? row).split('::');
        const m = fields.matcher ?? matcher;
        const a = fields.args ?? args;
        const name = String(fields.file ?? file).replace(/\.js$/, '');
        if (m === MATCHER && !String(a || '').trim() && GUARDS.includes(name))
        {
            if (at < 0) at = out.length;
            picked.add(name);
            continue;
        }
        out.push(typeof row === 'string' ? row : `${row.file}::${m}${a ? `::${a}` : ''}`);
    }
    if (at < 0) return out;
    const names = GUARDS.filter((g) => picked.has(g));
    const list = listGuards && names.length < GUARDS.length ? `::${names.join(' ')}` : '';
    out.splice(at, 0, `${SELF}.js::${MATCHER}${list}`);
    return out;
}

// THE SLOW-RUN PROBE (audit 2026-10-14 HK15): 86 dispatcher runs took 1s or more in one week (max 12,086ms) and no row
// named the guard that spent it. A run past SLOW_MS - timed from the process's own start, so a slow node boot counts -
// writes one `mode: probe`, `kind: slow` row with each guard's ms, its own checks' and the boot's. Log only: the budget
// a guard gets is tuned on a week of these rows, never on one.
export const SLOW_MS = 1000;
export function slowProbe(timings: Record<string, unknown>, totalMs: number): LedgerFields | null
{
    if (!(totalMs > SLOW_MS)) return null;
    return { mode: 'probe', kind: 'slow', reason: `probe: slow - the dispatcher ran ${totalMs}ms`, detail: { branch: 'slow', total_ms: totalMs, ...timings } };
}

// ---- the hook -----------------------------------------------------------------------------------
async function main(): Promise<void>
{
    let stdin: Buffer;
    try { stdin = fs.readFileSync(0); }
    catch { stdin = Buffer.alloc(0); }
    // E1-3: the session this call belongs to narrows every twin check in this process - the dispatcher's and each
    // in-process guard's - to the twins wired when that session began (hook-prelude.mts useSession).
    let session: string | undefined;
    try { const id = (JSON.parse(stdin.toString('utf8')) || {}).session_id; session = typeof id === 'string' && id ? id : undefined; } catch { session = undefined; }
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        if (prelude.useSession) prelude.useSession(session);
        if (prelude.yieldToCopiedTwin(SELF, undefined, { session })) process.exit(0);
    }
    catch { /* an install without the prelude runs every guard */ }
    // the dispatcher's own checks first: a zsh fix hands every guard the command that will run
    const started = performance.now();
    globals.PARK_ONCE = new Set(); // hook-prelude.mts parkAct: this call's act is listed once, whichever guard parks it
    let own: OwnChecks = { stdin, results: [] };
    // a throw here loses these checks alone, with a notice to the user: every guard below still judges the call
    try { own = ownChecks(stdin); }
    catch (err) { own.results.push({ guard: `${SELF}.js`, code: 1, stdout: '', stderr: `${err instanceof Error ? err.stack : String(err)}\n` }); }
    stdin = own.stdin;
    const ownMs = performance.now() - started;
    const named = process.argv.slice(2).filter((a) => GUARDS.includes(a));
    // a command too long to read is refused at once: a guard that reads it would outlast the hook, and the refusal with it
    const guards = own.unreadable ? [] : named.length ? RUN_ORDER.filter((g) => named.includes(g)) : RUN_ORDER;
    const results = [...own.results];
    const spent: Record<string, number> = {};
    let protectiveBlock = false;
    let late = false;
    const overdue = (at: string): boolean =>
    {
        if (!(performance.now() > DEADLINE_MS)) return false;
        const refusal = lateRefusal(stdin, SELF, at, results, spent);
        if (refusal) results.push(refusal);
        late = true;
        return true;
    };
    for (const g of guards)
    {
        if (overdue(g)) break;
        const at = performance.now();
        const ran = await runGuard(path.join(import.meta.dirname, `${g}.js`), stdin);
        const r = unjudged(stdin, ran, PROTECTIVE) ?? ran;
        spent[g] = Math.round(performance.now() - at);
        results.push(r);
        // A protective deny is a correct answer alone, so it is answered now: a guard still to run that
        // stalls past the budget would otherwise drop it - a timed-out command hook's output is discarded, so the call is
        // refused with the timeout notice alone, or runs where the host drops onFailure (code.claude.com/docs/en/hooks, 'Timeouts').
        if (PROTECTIVE.has(g) && isDenied(r)) { protectiveBlock = true; break; }
    }
    // the sensitive runner's line, judged by the guards with a reader of their own (HK-01)
    if (!protectiveBlock && !late && !own.unreadable && stdin.includes('with-sensitive') && !overdue('the sensitive runner\'s lines'))
    {
        const at = performance.now();
        try { results.push(...await runnerResults(stdin, guards)); }
        catch (error)
        {
            // nothing judged the lines, so the secret guard's answer on them is lost
            const lost = guards.includes('guard-secret-value') ? unjudged(stdin, { guard: 'guard-secret-value.js', code: 1, stdout: '', stderr: '', error }, PROTECTIVE) : null;
            if (lost) results.push(lost);
        }
        spent['sensitive-runner'] = Math.round(performance.now() - at);
    }
    // a bare pattern beside a command something else refuses: its block stops recommending the run
    const quoting = own.quoting;
    if (quoting && results.some((r) => r !== quoting.alone && refuses(r))) results[results.indexOf(quoting.alone)] = quoting.beside;
    try
    {
        // a refused late run wrote its slow row already
        const slow = late ? null : slowProbe({ startup_ms: Math.round(started), own_ms: Math.round(ownMs), guards: spent }, Math.round(performance.now()));
        if (slow)
        {
            const payload: Payload | null = JSON.parse(stdin.toString('utf8'));
            let prelude: Prelude | null = null;
            try { prelude = require('./hook-prelude.mts') as Prelude; }
            catch { prelude = null; }
            if (payload && typeof payload === 'object' && !(prelude && (prelude.standDown(SELF) || prelude.cursorStandDown(payload, import.meta.filename))))
                ledgerRow(payload, prelude, slow);
        }
    }
    catch { /* telemetry never changes a verdict */ }
    exitWithVerdict(combine(results.sort((a, b) => GUARDS.indexOf(a.guard.replace(/\.js$/, '')) - GUARDS.indexOf(b.guard.replace(/\.js$/, '')))));
}

// Writes a dispatcher's combined answer and exits with its code once both streams have flushed: a pipe write can still be
// pending on macOS. The file dispatcher ends through it too.
export function exitWithVerdict(verdict: Combined): void
{
    let pending = 0;
    const done = () => { if (--pending <= 0) process.exit(verdict.code); };
    const outputs: Array<[NodeJS.WriteStream, string]> = [[process.stdout, verdict.stdout], [process.stderr, verdict.stderr]];
    for (const [stream, text] of outputs)
        if (text) { pending++; stream.write(text, done); }
    if (!pending) process.exit(verdict.code);
}

// main starts after the thin entry has set module.exports: hook-prelude.mts reads require.main.exports.MATCHER while a guard runs.
// The LAST statement sets the marker. The entry and the runner take the file for loaded only with it, and `ran` starts
// main only with it: a copy cut short, or one that throws on its last line, has read nothing when the fallback asks.
export let LOADED_WHOLE = false;
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() => (LOADED_WHOLE ? main() : undefined)).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); }) : undefined;
LOADED_WHOLE = true;
