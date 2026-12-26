// The env, approval, window and memory steps of writeSettings (settings-write.mts). Each takes the context of one call first and holds no state of its own.
import path from 'node:path';
import { valueHash } from './stamp-command.mts';
import * as modes from './modes.mts';
import { APPROVAL_KEYS, ENABLED_SERVERS_KEY } from './settings-write-constants.mts';
import type { Env, Settings, Rows } from './settings-types.mts';
import type { SettingsWriteContext } from './settings-write-context.mts';
import { compactAt } from './settings-shape.mts';
import { finalName } from './settings-env.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { isPlainObject } from '../core/values.mts';
import { HOOKS_OFF_KEY } from '../../stack/hooks/layout-variables-constants.mts';

export const movable = (ctx: SettingsWriteContext, key: string): boolean => ctx.MOVED.has(key) || ctx.renameFrom.has(key);
const reseeds = (ctx: SettingsWriteContext, key: string): string[] => (ctx.migrations.reseed || []).filter(([k]) => k === key).flatMap(([, bad, to]) => [bad, to]);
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
    for (const listKey of APPROVAL_KEYS)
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
        else if (!dropped && !list.length && ctx.dropEmptyApprovals && listKey === ENABLED_SERVERS_KEY)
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
export const childSeedsOf = (ctx: SettingsWriteContext, key: string): boolean => !ctx.MOVED.has(key) || layout.MEMBER_NEVER.has(key) || (ctx.childEnv?.ignored || []).includes(key);
export const overridden = (ctx: SettingsWriteContext, key: string, heldFile: string | null = null): void => { if (!ctx.overrides.has(key)) { ctx.overrides.add(key); ctx.log(`  variables: ${key} set in .claude/settings.local.json (it overrides ${heldFile ? path.basename(heldFile) : layout.VARIABLES_FILE} here)`); } };
// CUSTOM MEMORY (ALFRED_CODE_MEMORY=custom, applyEnv 3e): Claude Code's own memory off in this project's own file at every
// scope, ledgered, so a switch back or an uninstall takes it back. A value the user set is theirs - kept, and named where it
// works against the mode. The env as this run leaves it, the way the window pass reads it, the override first (Ruling 13).
// Returns whether the switch this file now holds is the stack's.
export function memoryPass(ctx: SettingsWriteContext): boolean
{
    const memPrior = priorSettings(ctx);
    const env = { ...ctx.memberEnv, ...(isPlainObject(ctx.inheritedEnv) ? ctx.inheritedEnv : {}), ...(isPlainObject(ctx.data.env) ? ctx.data.env : {}), ...(ctx.overlay || {}) };
    const custom = env.ALFRED_CODE_MEMORY === 'custom';
    const has = Object.hasOwn(ctx.data, 'autoMemoryEnabled');
    const ours = has && memPrior !== null && memPrior.autoMemoryEnabled === valueHash(JSON.stringify(ctx.data.autoMemoryEnabled));
    // A value of the user's own is named on the run that answers the question or drops the stack's row, not on every run.
    const say = Boolean(ctx.memory && ctx.memory.value) || Boolean(memPrior && Object.hasOwn(memPrior, 'autoMemoryEnabled'));
    // An unread variables file hides the mode unless this file or the run gives it: the switch and its row stay as they are.
    if (ctx.heldUnread && ![ctx.data.env, ctx.overlay].some((e) => isPlainObject(e) && e.ALFRED_CODE_MEMORY !== undefined)) return ours;
    if (custom && !has)
    {
        ctx.data.autoMemoryEnabled = false;
        ctx.changed = true;
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: false written - ALFRED_CODE_MEMORY is custom, so Claude's own memory is off and your ranked memory tool`
            + ' holds the lessons');
        return true;
    }
    if (custom && ours) return true;
    if (custom && ctx.data.autoMemoryEnabled === true && say)
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: true kept - yours; custom memory needs it off, so Claude's own memory stays on beside your memory tool`);
    else if (!custom && ours)
    {
        delete ctx.data.autoMemoryEnabled;
        ctx.changed = true;
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: false removed - ALFRED_CODE_MEMORY is no longer custom, so Claude's own memory is back on`);
    }
    else if (!custom && ctx.data.autoMemoryEnabled === false && say)
        ctx.log(`  ${ctx.label}: autoMemoryEnabled: false kept - yours; native memory needs it on, so Claude's own memory stays off until you remove it`);
    return false;
}
export const priorEnv = (ctx: SettingsWriteContext, name: string): Rows | null => (ctx.prior && ctx.prior.env ? ctx.prior.env[name] || {} : null);
// The last run's rows of the other settings of this file; null where no ledger holds any.
export const priorSettings = (ctx: SettingsWriteContext): Rows | null => (ctx.prior && ctx.prior.settings ? ctx.prior.settings[ctx.label] || {} : null);
// The mode block (modes.mts): the user's typed modes, out of every pass of the run and back in place before the write, through the
// function this returns. A value still at the stack's own ledger row that B1's reseed list corrects is corrected in place (a 2.12
// seed of SCORER 0).
export const setModesAside = (ctx: SettingsWriteContext): ReturnType<typeof modes.setAside> => modes.setAside(ctx.data, ctx.label, (key, from, value) =>
{
    const row = (ctx.migrations.reseed || []).find(([k, bad]) => k === key && bad === String(value));
    if (!row || ctx.hereRows[from] !== valueHash(value)) return value;
    ctx.log(`  ${ctx.label} env: ${key} reset to ${row[2]} (the stack's old seed)`);
    return row[2];
});
// The env rows the move took out of settings.json (moveToLocal), under the file's own and variables.json's values - but not a
// row whose name, or the name a rename gives it, settings.json still holds: that value is the user's and applies. Returns the rows taken.
export function takeCarried(ctx: SettingsWriteContext): Env
{
    const typed = isPlainObject(ctx.inheritedEnv) ? ctx.inheritedEnv : {};
    const take = { ...ctx.carried };
    for (const key of Object.keys(take).filter((k) => Object.hasOwn(typed, renamedTo(ctx, k))))
    {
        ctx.log(`  ${ctx.label} env: ${key} not carried - settings.json holds ${renamedTo(ctx, key)}, which applies`);
        delete take[key];
    }
    if (Object.keys(take).length && (ctx.data.env === undefined || isPlainObject(ctx.data.env))) ctx.data.env = { ...take, ...(ctx.data.env || {}) };
    return take;
}
// A joined child (workspace-env.mts envPlan): a copy a 2.12 child kept of an inherited value goes - the chain gives it the
// same value (D4 step 5) - and so do the part entries of its HOOKS_OFF a member's settings hold, which D4 merges back.
export function leaveMemberValues(ctx: SettingsWriteContext): void
{
    const { childEnv, data: { env } } = ctx;
    if (!childEnv || !isPlainObject(env)) return;
    for (const key of childEnv.copies || []) if (Object.hasOwn(env, key))
    { delete env[key]; ctx.log(`  ${ctx.label} env: ${key} removed - a copy of the value the workspace gives this project`); }
    for (const key of childEnv.seeds || []) if (Object.hasOwn(env, key))
    { delete env[key]; ctx.log(`  ${ctx.label} env: ${key} removed - a stack seed, so the workspace's value reaches this project`); }
    const drop = new Set(childEnv.hooksOffDrop || []);
    const off = env[HOOKS_OFF_KEY];
    if (!drop.size || typeof off !== 'string') return;
    const now = off.split(',').map((e) => e.trim()).filter((e) => e && !drop.has(e)).join(',');
    if (now === off) return;
    env[HOOKS_OFF_KEY] = now;
    ctx.log(`  ${ctx.label} env: ${HOOKS_OFF_KEY} = ${now || '(empty)'} - ${[...drop].join(', ')} come from the workspace at load`);
}
// The auto-compact window per model: since mode commands v2 the windows are writeModes's alone (modes.mts refresh, after
// this pass, from the mode file's ALFRED_CODE_AUTO_COMPACT). This pass only takes back a row an earlier release seeded and
// ledgered here while it still holds that value; one the user changed is theirs and stays.
export function dropSeededWindows(ctx: SettingsWriteContext): void
{
    const models = ctx.data.modelSettings;
    const rows = priorSettings(ctx);
    if (!isPlainObject(models) || !rows) return;
    const gone: string[] = [];
    for (const [id, entry] of Object.entries(models))
    {
        if (!isPlainObject(entry) || !Object.hasOwn(entry, 'autoCompactWindow') || rows[compactAt(id)] !== valueHash(JSON.stringify(entry.autoCompactWindow))) continue;
        gone.push(id);
        delete entry.autoCompactWindow;
        if (!Object.keys(entry).length) delete models[id];
    }
    if (!Object.keys(models).length) delete ctx.data.modelSettings;
    if (gone.length) { ctx.log(`  ${ctx.label}: autoCompactWindow removed for ${gone.join(', ')} - the stack wrote it and no longer seeds it here`); ctx.changed = true; }
}
