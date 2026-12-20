// The general-info area of `status-tables` (`/alfred-code:status` step 2): the reads - the stamp, the plugin listing, the settings
// env, the workspace and plan-status children - and the table and pasted lines the rows file builds from them. Nothing here writes a file.
import fs from 'node:fs';
import path from 'node:path';
import { agentsLine } from '../stack/hooks/layout-variables.mts';
import { agentsDataRoot, readAgents } from './install/agents-read.mts';
import { GENERAL_HEAD, GONE_CHILD, PLAN_CHECK_PROBLEM, PROBLEMS_EXIT } from './status-tables-general-constants.mts';
import { generalLines, generalRows } from './status-tables-general-rows.mts';
import type { PlansRead, PluginRead, WorkspaceRead } from './status-tables-general-types.mts';
import { Unavailable, stackView, stampText, table, type Ctx } from './status-tables-context.mts';

const lines = (text: string): string[] => text.split(/\r?\n/);
const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? '';
const failure = (got: { err: string; status: number | null }): string => `failed - ${firstLine(got.err) || `exit ${got.status}`}`;

function readPlugin(ctx: Ctx): PluginRead
{
    const listing = ctx.plugins();
    if (listing === null) return { state: 'no-cli' };
    const rows = listing.filter((r) => r.name === 'alfred-code');
    const row = rows.find((r) => r.enabled) ?? rows[0];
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
        if (kids.status !== 0) return { ...base, gone: 0, goneWhy: failure(kids) };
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
    if (!fs.existsSync(engine)) return { state: 'no-engine' };
    const list = ctx.go([engine, 'list']);
    if (list.why) return { state: 'unavailable', why: list.why };
    if (list.status !== 0) return { state: 'unavailable', why: failure(list) };
    const check = ctx.go([engine, 'check', '--all']);
    if (check.why) return { state: 'unavailable', why: check.why };
    const problems = lines(check.out).filter((l) => PLAN_CHECK_PROBLEM.test(l));
    // Exit 3 is `check` finding problems, which it prints; any other non-zero exit with no problem line is a failed call.
    if (check.status !== 0 && check.status !== PROBLEMS_EXIT && problems.length === 0) return { state: 'unavailable', why: failure(check) };
    return { state: 'ok', list: lines(list.out).filter((l) => l.trim() !== ''), problems };
}

// The agents the project serves, read as the installer reads it (`readAgents`: the workspace chain, the account's settings.json), so this line cannot drift from an install or an update.
export function agentsRow(ctx: Ctx): string
{
    // A read that throws says so on its own line, so one bad file cannot take the rest of the block down.
    try { return agentsLine(readAgents(ctx.root, { configDir: ctx.env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(ctx.root) })); }
    catch (err) { return `agents: unavailable - ${firstLine(err instanceof Error ? err.message : String(err))}`; }
}

// The table of eight rows, then the `agents:` line, then the lines pasted under it.
export function general(ctx: Ctx): string[]
{
    const input = { stamp: stampText(ctx.root), plugin: readPlugin(ctx), env: stackView(ctx.root), workspace: readWorkspace(ctx), plans: readPlans(ctx) };
    const under = [agentsRow(ctx), ...generalLines(input)];
    return [...table(GENERAL_HEAD, generalRows(input)), '', ...under];
}
