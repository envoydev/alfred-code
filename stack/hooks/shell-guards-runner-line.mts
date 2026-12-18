// shell-guards-runner-line.mts - the sensitive runner's line: each command line the secret guard's runner carries is judged by the guards again, with the line cap.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import path from 'node:path';
import { createRequire } from 'node:module';
import type { GuardResult, Hso, Payload, Prelude, ShellWrites } from './shell-guards-types.mts';
import { askedReason, blockResult, firstLine, ledgerRow, parseOut } from './shell-guards-merge.mts';
import { isPayload } from './shell-guards-base.mts';
import { runGuard } from './shell-guards-runner.mts';
const require = createRequire(import.meta.url);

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
    let sw: ShellWrites;
    try { sw = require('./shell-writes.mts') as ShellWrites; }
    catch { return []; }
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : (process.env.CLAUDE_PROJECT_DIR || process.cwd());
    let lines: ReturnType<ShellWrites['sensitiveRuns']> = [];
    try { lines = sw.sensitiveRuns(command, { cwd }); }
    catch { lines = []; }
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
            const { json } = parseOut(r.stdout);
            const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
            const asked = askedReason(hso, prelude);
            const why = r.code === 2 ? r.stderr : hso.permissionDecision === 'deny' ? String(hso.permissionDecisionReason || '')
                : asked !== null ? asked
                : hso.updatedInput ? `${String(hso.additionalContext || '')}\nRewritten outside the runner, it would run as: ${String(hso.updatedInput.command || '').slice(0, 400)}` : null;
            if (why === null) continue;
            const text = `Blocked: the --with-sensitive runner runs \`${line.text.slice(0, 120)}\` through a shell, and that line is judged as the command it is - `
                + 'the runner masks only the stored values\' exact text in its output, so it never makes a line safe.\n'
                + `${g}.js on the line:\n${String(why).trim()}\n`
                + 'Run the line\'s safe form instead, outside the runner or inside it; nothing ran.';
            out.push(childBlockResult(payload, text, `${g}.js`, r.verdict && r.verdict.cls, r.verdict && r.verdict.route));
            ledgerRow(payload, prelude, { reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null,
                detail: { branch: 'sensitive-runner', guard: g, matched: line.text.slice(0, 120) } });
        }
    }
    return out;
}
