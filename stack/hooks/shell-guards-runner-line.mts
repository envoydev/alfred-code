// shell-guards-runner-line.mts - the sensitive runner's line: each command line the secret guard's runner carries is judged by the guards again, with the line cap.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import path from 'node:path';
import { createRequire } from 'node:module';
import type { GuardResult, Hso, Payload, Prelude, ShellWrites } from './shell-guards-types.mts';
import { askedReason, blockResult, firstLine, lacksAnswer, ledgerRow, parseOut } from './shell-guards-merge.mts';
import { isPayload } from './shell-guards-base.mts';
import { PROTECTIVE, runGuard } from './shell-guards-runner.mts';
const require = createRequire(import.meta.url);

// ---- the sensitive runner's line (audit 2026-10-30 HK-01, the BLOCKER) ---------------------------------------------
// `node <guard> --with-sensitive -- "<command line>"` runs its line through a shell with the store's values in its
// environment, masking only those values' exact text in the output. shell-writes.mts carries the line like `sh -c`, so
// every guard reading through it judges the line already; the guards that keep a reader of their own - the secret guard
// (`cat .env` raw: the masker knows only the store's values) and the read guard - judge each line here, as the command
// it is. Their block, deny or rewrite of the line blocks the whole call: a rewrite cannot be spliced into the runner's
// quoted argument, and a line that needs one would print what the runner does not mask.
// At most RUNNER_LINES_MAX lines are judged (each is two guard runs); a command handing the runner more, or one naming it
// where the reader stopped (past the carried-script depth or the scan budget), blocks - judged conservatively past a cap,
// never let through (final review 2026-10-30, FB: four `-- "true"` calls then `-- "cat .env"` passed).

const OWN_READERS = ['guard-secret-value', 'guard-read-whole-file'];
const RUNNER_CAP_ROUTE = 'run at most 4 runner calls per command, each at the top level or inside one shell';
const RUNNER_LINE_ROUTE = "run the line's safe form instead, outside the runner or inside it";
const CHILD_CLASSES: string[] = ['route', 'critical', 'routine'];
// The wrap of a block an inner guard raised on a runner line: the inner guard's own class (a missing one reads as routine),
// and for a route the inner guard's own route, else the line's safe form. The inner guard ran nested, so it parked nothing.
function childBlockResult(payload: Payload, text: string, guard: string, cls: string | null | undefined, route: string | null | undefined)
{
    return blockResult(payload, text, guard, typeof cls === 'string' && CHILD_CLASSES.includes(cls) ? cls : 'routine', route || RUNNER_LINE_ROUTE);
}
// Why one guard holds a runner line back, with the class of the block; null where it lets the line run. A PROTECTIVE guard that gave
// no answer judged nothing, so its line is held too.
export function heldLine(result: GuardResult, prelude: Prelude | null): { why: string; cls: string | undefined } | null
{
    const name = result.guard.replace(/\.js$/, '');
    if (PROTECTIVE.has(name) && lacksAnswer(result))
        return { why: `${name} could not finish its check (its file is missing or it failed), so this line was not judged.`, cls: 'critical' };
    const { json } = parseOut(result.stdout);
    const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
    const why = result.code === 2 ? result.stderr : hso.permissionDecision === 'deny' ? String(hso.permissionDecisionReason || '')
        : askedReason(hso, prelude)
        ?? (hso.updatedInput ? `${String(hso.additionalContext || '')}\nRewritten outside the runner, it would run as: ${String(hso.updatedInput.command || '').slice(0, 400)}` : null);
    return why === null ? null : { why, cls: result.verdict?.cls };
}
const RUNNER_LINES_MAX = 4;
export async function runnerResults(stdin: Buffer, guards: string[]): Promise<GuardResult[]>
{
    let parsed: unknown;
    try { parsed = JSON.parse(stdin.toString('utf8')); }
    catch { return []; }
    if (!isPayload(parsed)) return [];
    const payload: Payload = parsed;
    const toolInput = payload.tool_input;
    if (!toolInput || typeof toolInput.command !== 'string') return [];
    const command = toolInput.command;
    if (!/with-sensitive/.test(command)) return [];
    // a reader that does not load throws from here: no line was judged, and the dispatcher asks
    const sw = require('./shell-writes.mts') as ShellWrites;
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : (process.env.CLAUDE_PROJECT_DIR || process.cwd());
    let lines: ReturnType<ShellWrites['sensitiveRuns']> = [];
    try { lines = sw.sensitiveRuns(command, { cwd }); }
    catch { lines = Object.assign([], { unread: true }); }
    const out: GuardResult[] = [];
    let prelude: Prelude | null = null;
    try { prelude = require('./hook-prelude.mts') as Prelude; }
    catch { prelude = null; }
    const guarded = OWN_READERS.filter((name) => guards.includes(name));
    if (guarded.length && (lines.length > RUNNER_LINES_MAX || lines.unread))
    {
        const why = lines.unread ? 'names the --with-sensitive runner where the reader stopped (a shell nested more than three deep, or past the scan budget)'
            : `hands the --with-sensitive runner ${lines.length} command lines, more than ${RUNNER_LINES_MAX} judged in one call`;
        const text = `Blocked: this command ${why}, so a line would run unjudged - the runner masks only the stored values' exact text, never makes a line safe.\n`
            + `Run at most ${RUNNER_LINES_MAX} runner calls per command, each at the top level or inside one shell; nothing ran.`;
        const blocked = blockResult(payload, `${text}\n`, `${guarded[0]}.js`, 'route', RUNNER_CAP_ROUTE);
        ledgerRow(payload, prelude, { reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null,
            detail: { branch: 'sensitive-runner-cap', lines: lines.length, unread: Boolean(lines.unread) } });
        return [blocked];
    }
    for (const line of lines)
    {
        const inner = Buffer.from(JSON.stringify({ ...payload, cwd: line.cwd || payload.cwd, tool_input: { ...toolInput, command: line.text } }));
        for (const g of OWN_READERS.filter((name) => guards.includes(name)))
        {
            const r = await runGuard(path.join(import.meta.dirname, `${g}.js`), inner, { nested: true });
            const held = heldLine(r, prelude);
            if (held === null) continue;
            const text = `Blocked: the --with-sensitive runner runs \`${line.text.slice(0, 120)}\` through a shell, and that line is judged as the command it is - `
                + 'the runner masks only the stored values\' exact text in its output, so it never makes a line safe.\n'
                + `${g}.js on the line:\n${held.why.trim()}\n`
                + 'Run the line\'s safe form instead, outside the runner or inside it; nothing ran.';
            out.push(childBlockResult(payload, text, `${g}.js`, held.cls, r.verdict && r.verdict.route));
            ledgerRow(payload, prelude, { reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null,
                detail: { branch: 'sensitive-runner', guard: g, matched: line.text.slice(0, 120) } });
        }
    }
    return out;
}
