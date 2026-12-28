// The Stop chain's marker and the per-session state sweeps.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Env, Payload, Row, SweepOptions } from './hook-prelude-types.mts';
import { readSpan } from './hook-prelude-bytes.mts';
import { layout } from './hook-prelude-layout.mts';
import { baseName, envOf } from './hook-prelude-gates.mts';

// A Stop or SubagentStop hold is exit 2 with its reason on stderr. Claude Code takes one with a blank stdout for a missing script, and
// lets the stop through, where the reason holds 'No such file' or 'can't open' in any case (code.claude.com/docs/en/hooks, 'Exit
// code output'). A JSON object on stdout keeps it a hold: this is that object for such a reason, '' for any other.
const READS_AS_MISSING_SCRIPT = /no such file|can't open/i;
export const stopHoldOut = (reason: string): string => (READS_AS_MISSING_SCRIPT.test(reason) ? '{}\n' : '');

// THE STOP CHAIN (hooks audit 2026-10-08, S1). Three hooks can block a Stop (the stop contract,
// docs-session, the turn build check; answer length did until 2026-10-20), and `stop_hook_active` is true whenever Claude Code continues because ANY of
// them blocked ('true when Claude Code is already continuing as a result of a stop hook' - code.claude.com/docs/en/
// hooks, Stop input). A blocker that stood down on the flag alone never judged the close rewritten after a SIBLING's
// block ('Build fixed. Should I commit?' passed the stop contract). So each blocker marks its own block
// (markStopHeld) and stands down on a continuation only when IT held this cycle (stopHeldThisCycle): every blocker
// judges each rewritten close once more and blocks at most ONCE per cycle, so three blockers make at most three
// continuations - never a loop - with Claude Code's 8-consecutive-continuation cap the outer guard. A Stop with the
// flag false opens a new cycle and clears the hook's marker. Where a marker could not be written (an unwritable dir)
// a continuation stands down, the old reading - judging again there could block again.
export function stopMarkerFile(hook: unknown, input: Payload, env?: Env): string
{
    const dir = envOf(env || process.env, 'HOOK_LOG_DIR') || os.tmpdir();
    const part = (s: unknown): string => String(s || '').replace(/[^\w.-]/g, '_').slice(-80);
    return path.join(dir, `alfred-stop-held-${baseName(hook)}-${part(input.hook_event_name)}-${part(input.session_id || 'nosession')}-${part(input.agent_id || 'main')}`);
}
// The tail of the transcript searched for a tool call.
const CALLS_TAIL_BYTES = 2 * 1024 * 1024;
// opts.workSince (opt-in, the stop contract): a continuation that made a TOOL CALL after this hook's own block is new
// work, and its close is judged again - the marker is cleared and the cycle reopens (audit 2026-10-11 SD10, session
// 5e550005: after a prose-ask block the continuation ran an ask, a Skill, an Edit and a check, then closed on a new
// prose question nothing judged). A rewritten close with no call between stays held, so the once-per-close guard holds.
function toolCallSince(transcriptPath: string, sinceMs: number): boolean
{
    const size = fs.statSync(transcriptPath).size;
    const from = Math.max(0, size - CALLS_TAIL_BYTES);
    const lines = readSpan(transcriptPath, from, size - from).toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i -= 1)
    {
        const line = lines[i] ?? '';
        if (!line.includes('"tool_use"') || !line.includes('"assistant"')) continue;
        let o: Row | null;
        try { o = JSON.parse(line); } catch { continue; }
        if (!o || o.type !== 'assistant' || !o.message || !Array.isArray(o.message.content)) continue;
        const at = Date.parse(String(o.timestamp || ''));
        if (!Number.isFinite(at) || at <= sinceMs) continue;
        if (o.message.content.some((b) => b && b.type === 'tool_use')) return true;
    }
    return false;
}
export function stopHeldThisCycle(hook: unknown, input: Payload | null | undefined, env?: Env, opts?: { workSince?: boolean } | null): boolean
{
    if (!input || typeof input !== 'object' || !input.stop_hook_active)
    {
        try { if (input && typeof input === 'object') fs.rmSync(stopMarkerFile(hook, input, env), { force: true }); } catch { /* the next block rewrites it */ }
        return false;
    }
    try
    {
        const file = stopMarkerFile(hook, input, env);
        if (fs.existsSync(file))
        {
            if (opts && opts.workSince && input.hook_event_name === 'Stop' && typeof input.transcript_path === 'string')
            {
                let reopen = false;
                // the block's time is the ISO stamp markStopHeld wrote (a coarse-mtime file system rounds the mtime down)
                try
                {
                    const stamped = Date.parse(fs.readFileSync(file, 'utf8').trim());
                    reopen = toolCallSince(input.transcript_path, Math.max(fs.statSync(file).mtimeMs, Number.isFinite(stamped) ? stamped : 0));
                }
                catch { /* unreadable: held */ }
                if (reopen)
                {
                    fs.rmSync(file, { force: true });
                    return false;
                }
            }
            return true;
        }
        fs.accessSync(path.dirname(file), fs.constants.W_OK);
        return false;
    }
    catch { return true; }
}
export function markStopHeld(hook: unknown, input: Payload, env?: Env): void
{
    try { fs.writeFileSync(stopMarkerFile(hook, input, env), new Date().toISOString()); } catch { /* stopHeldThisCycle stands down where this cannot write */ }
}
// STATE HYGIENE (audit 2026-10-08 S9). The hooks' per-session state - the stop contract's markers and log, the
// fresh-session offers, the read guard's range logs, the Stop-chain markers above and
// `trivial-*` - was never pruned. sweepStale removes the FILES in `dir` named with `prefix` and untouched for 7 days,
// once per (dir, prefix) per process, inside a 50ms budget of its own (the docs-session sweep's pattern: a bounded,
// fail-silent pass a hook makes when it writes its own state). A file exactly at the cutoff is kept.
// The pass runs at most once a DAY per (dir, prefix) across processes: a stamp beside the state records the last one,
// so a hook call pays one stat, not a listing of the temp dir. Measured 2026-10-09: the two listings a Stop made of a
// 52,840-entry macOS temp dir were 78ms of a 136ms hook (47ms with the stamp), and the budget never bounded the listing.
// A folder inside the project that resolves outside it (a `sessions` link to another tree) is never stamped or swept:
// `project` (default CLAUDE_PROJECT_DIR) is compared by path, then by real path, and a throw reads as 'do not sweep'.
export const STALE_MS = 7 * 24 * 3600 * 1000;
export const STALE_BUDGET_MS = 50;
export const SWEEP_EVERY_MS = 24 * 3600 * 1000;
const sweptStale = new Set<string>();
export const sweepStamp = (dir: string, prefix: unknown): string => path.join(dir, `.alfred-sweep-${String(prefix).replace(/[^\w-]/g, '_')}`);
const underPath = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);
// The path-only test folds case whatever the platform: a false 'inside' only sends the folder on to the real-path test.
const lowerPath = (p: string): string => path.resolve(p).toLowerCase();
const realKey = (p: string): string =>
{
    if (layout && layout.dirKey) return layout.dirKey(p);
    const real = path.resolve(fs.realpathSync.native(p));
    return path.sep === '\\' ? real.toLowerCase() : real;
};
export function leavesProject(dir: string, project: string | undefined = process.env.CLAUDE_PROJECT_DIR): boolean
{
    try
    {
        if (!project || !underPath(lowerPath(dir), lowerPath(project))) return false;
        return !underPath(realKey(dir), realKey(project));
    }
    catch { return true; }
}
// Whether this call makes the pass: the stamp is `everyMs` old or absent, and it takes the new time. Claimed before the pass, so parallel
// hooks do not all list the dir; a dir that takes no stamp holds none of our state.
export function claimSweep(stamp: string, everyMs: number, now: number): boolean
{
    try { if (now - fs.statSync(stamp).mtimeMs < everyMs) return false; } catch { /* no stamp yet - this call sweeps */ }
    try { fs.writeFileSync(stamp, ''); const t = new Date(now); fs.utimesSync(stamp, t, t); return true; } catch { return false; }
}
export function sweepStale(dir: string, prefix: string, { now = Date.now(), maxAgeMs = STALE_MS, everyMs = SWEEP_EVERY_MS, project = process.env.CLAUDE_PROJECT_DIR, suffix = '' }: SweepOptions = {}): number
{
    const key = `${dir}\u0000${prefix}`;
    if (!dir || !prefix || sweptStale.has(key)) return 0;
    sweptStale.add(key);
    if (leavesProject(dir, project)) return 0;
    if (!claimSweep(sweepStamp(dir, prefix), everyMs, now)) return 0;
    const deadline = Date.now() + STALE_BUDGET_MS;
    let removed = 0;
    try
    {
        for (const name of fs.readdirSync(dir))
        {
            if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
            if (Date.now() > deadline) break;
            const file = path.join(dir, name);
            try
            {
                const st = fs.lstatSync(file);
                if (st.isFile() && now - st.mtimeMs > maxAgeMs) { fs.rmSync(file, { force: true }); removed++; }
            }
            catch { /* gone or unreadable - the next sweep */ }
        }
    }
    catch { /* no dir */ }
    return removed;
}
// An append-only log past `maxBytes` keeps its newest `keepBytes`, cut at a line start.
export function capLog(file: string, maxBytes = 1024 * 1024, keepBytes = 256 * 1024): boolean
{
    try
    {
        const size = fs.statSync(file).size;
        if (size <= maxBytes) return false;
        const kept = Math.min(keepBytes, size);
        const buf = readSpan(file, size - kept, kept);
        const nl = buf.indexOf(0x0a);
        fs.writeFileSync(file, nl >= 0 ? buf.subarray(nl + 1) : buf);
        return true;
    }
    catch { return false; }
}
