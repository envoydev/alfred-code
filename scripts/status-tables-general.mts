// The general-info area of `status-tables` (`/alfred-code:status` step 2): the reads - the stamp, the plugin listing, the settings
// env, the workspace and plan-status children - and the table and pasted lines the rows file builds from them. Nothing here writes a file.
import fs from 'node:fs';
import path from 'node:path';
import { GENERAL_HEAD, GONE_CHILD, PLAN_CHECK_PROBLEM } from './status-tables-general-constants.mts';
import { generalLines, generalRows } from './status-tables-general-rows.mts';
import type { PlansRead, PluginRead, WorkspaceRead } from './status-tables-general-types.mts';
import { Unavailable, stackView, stampText, table, type Ctx } from './status-tables-context.mts';

const lines = (text: string): string[] => text.split(/\r?\n/);
const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? '';

function readPlugin(ctx: Ctx): PluginRead
{
    const listing = ctx.plugins();
    if (listing === null) return { state: 'no-cli' };
    const rows = listing.filter((r) => r.name === 'alfred-code');
    const row = rows.find((r) => r.enabled) ?? rows[0];
    return row ? { state: 'listed', version: row.version, market: row.market, scope: row.scope, enabled: row.enabled } : { state: 'not-listed' };
}

// The workspace view already holds `workspace.js status`; `children` adds the gone ones. A failed `children` adds none.
function readWorkspace(ctx: Ctx): WorkspaceRead
{
    try
    {
        const view = ctx.workspace();
        const kids = ctx.go(ctx.script('scripts/workspace.js', 'children', '--root', '.'));
        const gone = kids.why === '' && kids.status === 0 ? lines(kids.out).filter((l) => GONE_CHILD.test(l)).length : 0;
        return { state: 'ok', lines: view.lines, own: view.own.size, ignored: view.ignored.length, gone };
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
    if (list.status !== 0) return { state: 'unavailable', why: `failed - ${firstLine(list.err) || `exit ${list.status}`}` };
    const check = ctx.go([engine, 'check', '--all']);
    if (check.why) return { state: 'unavailable', why: check.why };
    return { state: 'ok', list: lines(list.out).filter((l) => l.trim() !== ''), problems: lines(check.out).filter((l) => PLAN_CHECK_PROBLEM.test(l)) };
}

// The table of eight rows, then the lines pasted under it.
export function general(ctx: Ctx): string[]
{
    const input = { stamp: stampText(ctx.root), plugin: readPlugin(ctx), env: stackView(ctx.root), workspace: readWorkspace(ctx), plans: readPlans(ctx) };
    const under = generalLines(input);
    return [...table(GENERAL_HEAD, generalRows(input)), ...(under.length ? ['', ...under] : [])];
}
