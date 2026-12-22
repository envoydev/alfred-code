// settings-write-steps.mts - the nested functions and the memory pass of writeSettings (settings-write.mts), lifted to module scope (Rule L of the file-splits plan, task H6).
// Each takes the context of one writeSettings call first; this part holds no state of its own, and the context lives for one call.
import path from 'node:path';
import { valueHash } from './stamp-command.mts';
import type { DenyRow } from './stamp-command.mts';
import { stackSeat } from '../derive-state-command.mts';
import type { Settings, Rows } from './settings-types.mts';
import type { SettingsWriteContext } from './settings-write-context.mts';
import { plain, compactAt } from './settings-shape.mts';
import { finalName } from './settings-env.mts';
import * as layout from '../../stack/hooks/layout.mts';

export const movable = (ctx: SettingsWriteContext, key: string): boolean => ctx.MOVED.has(key) || ctx.renameFrom.has(key);
export const reseeds = (ctx: SettingsWriteContext, key: string): string[] => (ctx.migrations.reseed || []).filter(([k]) => k === key).flatMap(([, bad, to]) => [bad, to]);
export const seedsOf = (ctx: SettingsWriteContext, key: string): string[] => [...ctx.catalog.filter((r) => r.key === key && !r.written && r.seed !== false)
    .flatMap((r) => [String(r.default), ...(r.former_defaults || []).map(String)]), ...reseeds(ctx, key),
...(key === 'ALFRED_CODE_DOCS_VERSIONING' && ctx.docsVersioning && ctx.docsVersioning.seed ? [ctx.docsVersioning.seed] : [])];
export const stackSeed = (ctx: SettingsWriteContext, k: string): boolean => !Object.hasOwn(ctx.carried || {}, k) && ctx.hereRows[k] === valueHash(ctx.settingsEnv[k]) && seedsOf(ctx, k).includes(String(ctx.settingsEnv[k]));
export const renamedTo = (ctx: SettingsWriteContext, key: string): string => finalName(ctx.renameTo, key);
// enabledMcpjsonServers: an earlier release pre-approved the .mcp.json servers it registered. The stack registers
// none since 2.10.1, so the names it wrote leave (`mcpOff` - a name the user's own .mcp.json row holds is not
// passed): a leftover entry names a server that no longer exists - dead config that reads like a working knob.
// A list this run empties goes; the user's own entries stay. disabledMcpjsonServers the same: an engine left off was
// registered AND named there. The stale-row pass runs it over settings.json too.
export const approvals = (ctx: SettingsWriteContext, obj: Settings, lab: string): boolean =>
{
    let touched = false;
    for (const listKey of ['enabledMcpjsonServers', 'disabledMcpjsonServers'])
    {
        if (!Array.isArray(obj[listKey])) continue;
        const list = obj[listKey];
        let dropped = false;
        for (const name of ctx.mcpOff) if (list.includes(name))
        { list.splice(list.indexOf(name), 1); touched = dropped = true; ctx.log(`  ${lab}: dropped ${listKey} entry ${name} (no longer registered here)`); }
        if (dropped && !list.length) delete obj[listKey];
        // Every release before 2.10.1 created enabledMcpjsonServers on each write, an empty one on the plugin route, so on
        // the first update past the retirement an empty list is the stack's and goes, as uninstall takes it. An empty
        // disabledMcpjsonServers was never the stack's (R116), so it stays.
        else if (!dropped && !list.length && ctx.dropEmptyApprovals && listKey === 'enabledMcpjsonServers')
        { delete obj[listKey]; touched = true; ctx.log(`  ${lab}: dropped the empty enabledMcpjsonServers list an earlier release created`); }
    }
    return touched;
};
// The ledger row of a key in a file - under the name it had before this run's renames, when it was renamed. A file the
// ledger holds no env for (no stamp, or one from before the ledger) leaves the reseed to the value match, as it was.
export const stackWrote = (ctx: SettingsWriteContext, fileLabel: string, key: string, value: unknown): boolean =>
{
    const held = ctx.prior && ctx.prior.env ? ctx.prior.env : {};
    // A moved key's row sits under the variables ledger label; this run's own file reads both.
    const rows = held[fileLabel] || (ctx.vars && fileLabel === ctx.label && held[layout.VARIABLES_LEDGER])
        ? { ...(held[fileLabel] || {}), ...(ctx.vars && fileLabel === ctx.label ? held[layout.VARIABLES_LEDGER] || {} : {}) } : null;
    if (!rows) return true;
    const names = [key, ...(ctx.migrations.renames || []).filter(([, to]) => to === key).map(([from]) => from)];
    return names.some((n) => rows[n] === valueHash(value));
};
export const childSeedsOf = (ctx: SettingsWriteContext, key: string): boolean => !ctx.MOVED.has(key) || ctx.NEVER_CHAINED.has(key) || (ctx.childEnv!.ignored || []).includes(key);
export const overridden = (ctx: SettingsWriteContext, key: string, heldFile: string | null = null): void => { if (!ctx.overrides.has(key)) { ctx.overrides.add(key); ctx.log(`  variables: ${key} set in .claude/settings.local.json (it overrides ${heldFile ? path.basename(heldFile) : layout.VARIABLES_FILE} here)`); } };
export const held = (ctx: SettingsWriteContext, models: NonNullable<Settings['modelSettings']>, id: string): boolean =>
{
    const entry = models[id];
    return plain(entry) && Object.hasOwn(entry, 'autoCompactWindow') && ctx.acwPrior![compactAt(id)] === valueHash(JSON.stringify(entry.autoCompactWindow));
};
// CUSTOM MEMORY (ALFRED_CODE_MEMORY=custom, applyEnv 3e): Claude Code's own memory off in this project's own file at every
// scope, ledgered, so a switch back or an uninstall takes it back. A value the user set is theirs - kept, and named where it
// works against the mode. The env as this run leaves it, the way the window pass reads it, the override first (Ruling 13).
export function memoryPass(ctx: SettingsWriteContext): void
{
    const memPrior: Rows | null = ctx.prior && ctx.prior.settings ? ctx.prior.settings[ctx.label] || {} : null;
    const env = { ...ctx.memberEnv, ...(plain(ctx.inheritedEnv) ? ctx.inheritedEnv : {}), ...(plain(ctx.data.env) ? ctx.data.env : {}), ...(ctx.overlay || {}) };
    const custom = env.ALFRED_CODE_MEMORY === 'custom';
    const has = Object.hasOwn(ctx.data, 'autoMemoryEnabled');
    const ours = has && memPrior !== null && memPrior.autoMemoryEnabled === valueHash(JSON.stringify(ctx.data.autoMemoryEnabled));
    // A value of the user's own is named on the run that answers the question or drops the stack's row, not on every run.
    const say = Boolean(ctx.memory && ctx.memory.value) || Boolean(memPrior && Object.hasOwn(memPrior, 'autoMemoryEnabled'));
    // An unread variables file hides the mode unless this file or the run gives it: the switch and its row stay as they are.
    if (ctx.heldUnread && ![ctx.data.env, ctx.overlay].some((e) => plain(e) && e.ALFRED_CODE_MEMORY !== undefined)) { ctx.memOwned = ours; return; }
    if (custom && !has)
    {
        ctx.data.autoMemoryEnabled = false;
        ctx.memOwned = ctx.changed = true;
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: false written - ALFRED_CODE_MEMORY is custom, so Claude's own memory is off and your ranked memory tool`
            + ' holds the lessons');
    }
    else if (custom && ours) ctx.memOwned = true;
    else if (custom && ctx.data.autoMemoryEnabled === true && say)
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: true kept - yours; custom memory needs it off, so Claude's own memory stays on beside your memory tool`);
    else if (!custom && ours)
    {
        delete ctx.data.autoMemoryEnabled;
        ctx.changed = true;
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: false removed - ALFRED_CODE_MEMORY is no longer custom, so Claude's own memory is back on`);
    }
    else if (!custom && ctx.data.autoMemoryEnabled === false && say)
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: false kept - yours; native memory needs it on, so Claude's own memory stays off until you remove it`);
}
export const priorEnv = (ctx: SettingsWriteContext, name: string): Rows | null => (ctx.prior && ctx.prior.env ? ctx.prior.env[name] || {} : null);
export const ownDeny = (ctx: SettingsWriteContext, entry: string): boolean => ctx.denySpecs.includes(entry) || Boolean(stackSeat(entry));
export const shippedGone = (ctx: SettingsWriteContext, x: DenyRow): boolean => x.file === ctx.label && !ownDeny(ctx, x.entry) && ctx.deny!.includes(x.entry) && (ctx.ledger.shippedDeny || []).includes(x.entry);
