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
//     '+'-prefixed refspec, --mirror (incl. --mirror=<value>), or --all / --branches forced or under --prune;
//   - a deletion: a `:branch` (empty-source) refspec, or --delete / -d;
//   - named explicitly (refspec, normalized past any refs/heads/ prefix and one
//     layer of surrounding quotes), or a bare force/delete while HEAD is on a
//     protected branch - HEAD as it stands when the push runs, after any `git switch` /
//     `git checkout` / `git rebase <upstream> main` (or another protected branch) earlier in the command (audit 2026-10-30 HK-12);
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
import path from 'path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PROTECTED } from './guard-protected-force-push-constants.mts';
import { repoReads, resetAsked, shellWrites } from './guard-protected-force-push-git.mts';
import { protectedPushRoute } from './guard-protected-force-push-judge.mts';
import type { Payload } from './guard-protected-force-push-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./guard-protected-force-push.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;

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
            || (opts.includes('--prune') && opts.some((a) => /^--(?:all|branches)$/.test(a)))
            || refs.some((r) => /^[+:]/.test(r));
        if (!forced) continue;
        const dsts = refs.map((r) => (r.replace(/^\+/, '').split(':').pop() as string).replace(/^refs\/heads\//, ''));
        if (opts.some((a) => /^--(?:mirror|all|branches)$/.test(a)) || dsts.some((d) => PROTECTED.includes(d)))
            return { why: `This force-pushes or deletes a shared branch (${PROTECTED.join(', ')}), rewriting history others build on`, advice: 'Recommended: deny, unless you meant to rewrite it.' };
        if (!dsts.length)
            return { why: 'This force-pushes the current branch, and without the helper this guard cannot see which branch that is', advice: `Recommended: approve if the current branch is not ${PROTECTED.join(', ')}, else deny.` };
    }
    return null;
};

function main()
{
    resetAsked();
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
    const route = protectedPushRoute(command, cwd, shellWrites, repoReads);
    if (!route)
    {
        process.exit(0);
    }
    global.BLOCK_DETAIL = { branch: route };

    blockCall(payload, 'critical',
        'Blocked: rewriting or deleting a shared branch (main/master/develop, or the remote\'s default branch) is forbidden - a house rule enforced here, no prose copy to consult - ' +
        'no force-push, branch deletion, or --mirror. Push to a feature branch and open a PR; ' +
        'use --force-with-lease only on your own feature branch. If the user wants this push, it is theirs to decide: ' +
        'run it again after their next message, so this guard can ask them - never a way around this guard.\n');
}

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: unknown) {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-protected-force-push', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

// main starts after the thin entry has set module.exports. runGuard (shell-guards-command.mts) imports this module afresh per call and
// awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process whose main threw did, with exit code 1.
// The LAST statement sets the marker, which the entry and the runner ask for and `ran` waits for (shell-guards-command.mts).
export let LOADED_WHOLE = false;
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(() => (LOADED_WHOLE ? main() : undefined)) : undefined;
LOADED_WHOLE = true;
