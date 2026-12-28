// The general-info area (`/alfred-code:status` step 2): the reads - the stamp, the plugin listing, the settings env, the workspace and
// plan-status children - and the table and pasted lines general-rows.mts builds from them.
import path from 'node:path';
import { agentsDataRoot } from '../install/agents-read.mts';
import { agentsView } from '../install/agents-mine.mts';
import { GENERAL_HEAD, GONE_CHILD, PLAN_CHECK_PROBLEM, PROBLEMS_EXIT } from './constants.mts';
import { Unavailable } from './context.mts';
import { exists, stackView, stampText } from './effects.mts';
import { generalLines, generalRows } from './general-rows.mts';
import { failure, firstLine, lines, table } from './text.mts';
import type { Ctx, PlansRead, PluginRead, WorkspaceRead } from './types.mts';
import { coreOf } from './view.mts';
import { errorText } from '../core/values.mts';

function readPlugin(ctx: Ctx): PluginRead
{
    const listing = ctx.plugins();
    if (listing === null) return { state: 'no-cli' };
    const { row } = coreOf(listing);
    return row ? { state: 'listed', version: row.version, market: row.market, scope: row.scope, enabled: row.enabled } : { state: 'not-listed' };
}

// The workspace view already holds `workspace.js status`; `children` adds the gone ones. A failed `children` shows as `gone: unavailable - <why>`.
function readWorkspace(ctx: Ctx): WorkspaceRead
{
    try
    {
        const view = ctx.workspace();
        const kids = ctx.go(ctx.script('scripts/workspace.js', 'children', '--root', '.'));
        const base = { state: 'ok' as const, lines: view.lines, own: view.own.size, ignored: view.ignored.length };
        if (kids.why) return { ...base, gone: 0, goneWhy: kids.why };
        if (kids.status !== 0) return { ...base, gone: 0, goneWhy: `failed - ${failure(kids)}` };
        return { ...base, gone: lines(kids.out).filter((l) => GONE_CHILD.test(l)).length };
    }
    catch (err)
    {
        if (err instanceof Unavailable) return { state: 'unavailable', why: err.message };
        throw err;
    }
}

function readPlans(ctx: Ctx): PlansRead
{
    const engine = path.join(ctx.root, '.claude', 'hooks', 'plan-status.js');
    if (!exists(engine)) return { state: 'no-engine' };
    const list = ctx.go([engine, 'list']);
    if (list.why) return { state: 'unavailable', why: list.why };
    if (list.status !== 0) return { state: 'unavailable', why: `failed - ${failure(list)}` };
    const check = ctx.go([engine, 'check', '--all']);
    if (check.why) return { state: 'unavailable', why: check.why };
    const problems = lines(check.out).filter((l) => PLAN_CHECK_PROBLEM.test(l));
    // Exit 3 is `check` finding problems, which it prints; any other non-zero exit with no problem line is a failed call.
    if (check.status !== 0 && check.status !== PROBLEMS_EXIT && problems.length === 0) return { state: 'unavailable', why: `failed - ${failure(check)}` };
    return { state: 'ok', list: lines(list.out).filter((l) => l.trim() !== ''), problems };
}

// The agents the project serves, read as the installer reads it (`agentsView`: the workspace chain, the account's settings.json), so these lines cannot drift from an install or an update.
export function agentsRow(ctx: Ctx): string
{
    // A read that throws says so on its own line, so one bad file cannot take the rest of the block down.
    try { return agentsView(ctx.root, { configDir: ctx.env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(ctx.root) }).lines.join('\n'); }
    catch (err) { return `agents: unavailable - ${firstLine(errorText(err))}`; }
}

// The table of eight rows, then the `agents:` line, then the lines pasted under it.
export function general(ctx: Ctx): string[]
{
    const input = { stamp: stampText(ctx.root), plugin: readPlugin(ctx), env: stackView(ctx.root), workspace: readWorkspace(ctx), plans: readPlans(ctx) };
    const under = [agentsRow(ctx), ...generalLines(input)];
    return [...table(GENERAL_HEAD, generalRows(input)), '', ...under];
}
