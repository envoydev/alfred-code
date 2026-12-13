// The settings writer: one pass over a settings file - env, deny list, hooks - and the ledger rows it leaves.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import { stackSeat } from '../derive-state-command.mts';
import { valueHash } from './stamp-command.mts';
import type { DenyRow } from './stamp-command.mts';
import { SKILL_BUDGET_KEY } from './skill-budget-constants.mts';
import { seedSkillBudget } from './skill-budget.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as modes from './modes.mts';
import * as variables from './variables.mts';
import type { WriteOptions, Managed, Settings, Rows, Env, Decision } from './settings-types.mts';
import { readSettings, putFile } from './settings-files.mts';
import { plain, compactAt } from './settings-shape.mts';
import { finalName, applyEnv, ROUTE_KEY, renameEnv, retireAndReseed, respellHooksOff } from './settings-env.mts';
import { wiringsOf, specParts, ledgerEnv, releaseWirings, unwireIds } from './settings-ledger.mts';
import { foldDispatchers, ATTRIBUTION_OFF } from './settings-hook-table.mts';
import { hookCommand, wireHooks } from './settings-hooks.mts';
import { removeSeatDenies } from './settings-deny.mts';
import { rekeyOverrides, mergedOverride, noPartSwitch, plainSpelling, quoted, partsWord } from './settings-overrides.mts';
import { moveVariables } from './settings-variables.mts';
import { BY_STACK_KEY } from './hooks-off-constants.mts';

export function writeSettings(opts: WriteOptions): { written: boolean, refused: boolean, managed?: Managed, variablesMoved?: string[] }
{
    const {
        file, hookSpecs = [], retiredHooks = [], denySpecs = [], retiredDeny = [],
        seatNames = [],
        mcpOff = [], dropEmptyApprovals = false, catalog = [], migrations = {},
        docsVersioning, docsPath = null, autoCompact = null, memory = null, hooksOff, hooksAnswered = false, hooksOffInputs = null, inheritedEnv = null, renamed = null,
        inheritedOverrides = null, sharedFile = null, attribution = null, worktreeBase = null, skillBudget = null, compactWindows = null, ledger = {},
        variablesFile = null, childEnv = null, keepOwn = false, carried = {}, routeKey = null, log = () => {}, note = () => {}, report = null,
    } = opts;
    // R10: the last run's ledger (null - no stamp, or one from before it: the fallback) and the hook
    // wirings the RELEASE writes, whatever this run's selection wires.
    const prior = ledger.prior || null;
    // The seats whose `Agent(<core>:<seat>)` row is the stack's to remove: those named, and every old name a seat was renamed from.
    const seatRows = [...new Set([...seatNames, ...Object.keys((renamed && renamed.agents) || {})])];
    // M6: every log line names the file this run writes - settings.local.json at local scope.
    const label = path.basename(file);
    let data: Settings;
    let fileText;
    try { ({ data, text: fileText } = readSettings(file)); }
    catch (err) { note((err as Error).message); return { written: false, refused: true }; }
    // The mode block (modes.mts): the user's typed modes, out of every pass below and back in place before the write. A value
    // still at the stack's own ledger row that B1's reseed list corrects is corrected in place (a 2.12 seed of SCORER 0).
    const modeRows: Rows = (prior && prior.env && prior.env[label]) || {};
    const putModesBack = modes.setAside(data, label, (key, from, value) =>
    {
        const row = (migrations.reseed || []).find(([k, bad]) => k === key && bad === String(value));
        if (!row || modeRows[from] !== valueHash(value)) return value;
        log(`  ${label} env: ${key} reset to ${row[2]} (the stack's old seed)`);
        return row[2];
    });
    // THE MOVE (workspace roles and variables, D5): `variablesFile` is the project's .variables where this run keeps the
    // stack's variables - null keeps them in this file, as before 3.0.0 (git ignores the data root, a local-scope run over
    // a tracked file, a caller that names none). The file's values join the env every pass below reads, the file winning
    // (D4 step 3 over 4), so the seeds, the migrations and the window and memory passes see one view; after them the
    // moved keys leave this file for .variables, each only once it reads back equal (the one-way gate).
    const vars = variablesFile ? variables : null;
    const { VARIABLE_KEYS, MODE_KEYS, MEMBER_NEVER: NEVER_CHAINED } = layout;
    const MOVED = new Set(VARIABLE_KEYS);
    const renameFrom = new Set((migrations.renames || []).filter(([, to]) => MOVED.has(to)).map(([from]) => from));
    const movable = (key: string): boolean => MOVED.has(key) || renameFrom.has(key);
    // A key retired whatever its value is read from .variables too, so the retire pass drops it and the move writes the line
    // out (complexity stage 1 B9: ALFRED_CODE_FORGE_WATCH, seeded there since 3.0.0).
    const retiredAny = new Set((migrations.retired || []).filter(([, onlyWhen]) => onlyWhen === null || onlyWhen === undefined).map(([key]) => key));
    const settingsEnvBefore = data.env === undefined ? null : JSON.stringify(data.env);
    const settingsEnv = plain(data.env) ? data.env : {};
    const settingsHad = new Set(Object.keys(settingsEnv).filter(movable));
    const reseeds = (key: string): string[] => (migrations.reseed || []).filter(([k]) => k === key).flatMap(([, bad, to]) => [bad, to]);
    const seedsOf = (key: string): string[] => [...catalog.filter((r) => r.key === key && !r.written && r.seed !== false)
        .flatMap((r) => [String(r.default), ...(r.former_defaults || []).map(String)]), ...reseeds(key),
    ...(key === 'ALFRED_CODE_DOCS_VERSIONING' && docsVersioning && docsVersioning.seed ? [docsVersioning.seed] : [])];
    // Ruling 12: at project and user scope a variable this file held is this machine's own override - set aside, it rides
    // the env pass as its overlay and goes back in place below, never ledgered and never moved. A seed still at the row the
    // stack ledgered here (a .variables the run could not use) is the stack's own and moves - final review finding 2. A key
    // the move carried is not: its row was settings.json's until this run, and the value this file holds is the user's.
    const hereRows: Rows = (prior && prior.env && prior.env[label]) || {};
    const stackSeed = (k: string): boolean => !Object.hasOwn(carried || {}, k) && hereRows[k] === valueHash(settingsEnv[k]) && seedsOf(k).includes(String(settingsEnv[k]));
    const mine = [...settingsHad].filter((k) => !stackSeed(k));
    const own = keepOwn && vars && mine.length ? Object.fromEntries(mine.map((k) => [k, settingsEnv[k]])) : null;
    for (const key of own ? mine : []) delete settingsEnv[key];
    const fileValues: Env = {};
    if (vars && variablesFile && (data.env === undefined || plain(data.env)))
    {
        for (const [key, value] of Object.entries(vars.read(variablesFile).values)) if (movable(key) || retiredAny.has(key)) fileValues[key] = value;
        // The loader's order (D4): settings.local.json over .variables - so a local-scope run's own file keeps a value
        // typed there, and the move carries the value every reader already saw.
        if (Object.keys(fileValues).length) data.env = { ...fileValues, ...(data.env || {}) };
    }
    // The env rows the move took out of settings.json (moveToLocal), under the file's own and .variables' values - but not a
    // row whose name, or the name a rename gives it, settings.json still holds: that value is the user's and applies.
    const renameTo = new Map((migrations.renames || []).map(([from, to]) => [from, to]));
    const renamedTo = (key: string): string => finalName(renameTo, key);
    const typed = plain(inheritedEnv) ? inheritedEnv : {};
    const take = { ...carried };
    for (const key of Object.keys(take).filter((k) => Object.hasOwn(typed, renamedTo(k))))
    {
        log(`  ${label} env: ${key} not carried - settings.json holds ${renamedTo(key)}, which applies`);
        delete take[key];
    }
    if (Object.keys(take).length && (data.env === undefined || plain(data.env))) data.env = { ...take, ...(data.env || {}) };
    const envBefore = plain(data.env) ? { ...data.env } : {};
    // The members' values (D4 step 5) sit under every own layer when the passes below read the windows and the memory switch.
    const memberEnv = childEnv && plain(childEnv.memberEnv) ? childEnv.memberEnv : {};
    // A joined child (workspace.mts envPlan): a copy a 2.12 child kept of an inherited value goes - the chain gives it the
    // same value (D4 step 5) - and so do the part entries of its HOOKS_OFF a member's settings hold, which D4 merges back.
    if (childEnv && plain(data.env))
    {
        for (const key of childEnv.copies || []) if (Object.hasOwn(data.env, key))
        { delete data.env[key]; log(`  ${label} env: ${key} removed - a copy of the value the workspace gives this project`); }
        for (const key of childEnv.seeds || []) if (Object.hasOwn(data.env, key))
        { delete data.env[key]; log(`  ${label} env: ${key} removed - a stack seed, so the workspace's value reaches this project`); }
        const drop = new Set(childEnv.hooksOffDrop || []);
        const off = data.env.ALFRED_CODE_HOOKS_OFF;
        if (drop.size && typeof off === 'string')
        {
            const now = off.split(',').map((e) => e.trim()).filter((e) => e && !drop.has(e)).join(',');
            if (now !== off) { data.env.ALFRED_CODE_HOOKS_OFF = now; log(`  ${label} env: ALFRED_CODE_HOOKS_OFF = ${now || '(empty)'} - ${[...drop].join(', ')} come from the workspace at load`); }
        }
    }
    const denyBefore = plain(data.permissions) && Array.isArray(data.permissions.deny) ? [...data.permissions.deny] : [];
    const wiredBefore = new Set(wiringsOf(data.hooks).map((w) => w.id));

    // The shell and file guards' rows fold into one dispatcher row each, naming a strict subset in its args.
    const wired = foldDispatchers(hookSpecs, { listGuards: true });
    const specs = wired.map((row) =>
    {
        const parts = specParts(row);
        const [fileName = '', matcher = '', args = ''] = String(parts.file ?? row).split('::').concat(['', '']);
        return { matcher: parts.matcher ?? matcher, ...hookCommand(parts.file ?? fileName, parts.args ?? args) };
    }).filter((s) => s.matcher);

    let changed = wireHooks(data, specs, retiredHooks);

    // permissions.deny: union-merge the secret-file Read blocks, preserving any the project set. A `permissions` that is
    // not an object, or a `deny` that is not a list, is the user's (R070, final review I2 - it threw, or a null was
    // replaced): named, left as it is, and no deny pass below touches this file; its ledger rows stand as recorded.
    const permsNotObject = Object.hasOwn(data, 'permissions') && !plain(data.permissions);
    const denyRefused = permsNotObject || (plain(data.permissions) && Object.hasOwn(data.permissions, 'deny') && !Array.isArray(data.permissions.deny));
    if (denyRefused) note(`${label}: ${permsNotObject ? 'permissions is not an object' : 'permissions.deny is not a list'} - left as it is; no deny entry is written to it this run`);
    const deny = denyRefused ? null : ((data.permissions ??= {}).deny ??= []);
    if (deny) for (const rule of denySpecs) if (!deny.includes(rule)) { deny.push(rule); changed = true; }
    // Entries this stack once wrote and no longer does: drop exactly those strings, so an update
    // clears what an older install seeded. A project's own entry is never touched.
    if (deny) for (const rule of [...deny]) if (retiredDeny.includes(rule))
    { deny.splice(deny.indexOf(rule), 1); changed = true; log(`  ${label}: dropped retired deny entry ${rule}`); }
    // No seat is denied: every seat is a project copy, and an unpicked one has none. The `Agent(alfred-code:<seat>)` rows an
    // older install wrote - for a seat this release ships, retired or renamed (`seatNames`) - go, ledgered or not; a row naming
    // any other seat, and every other permission row, is the user's and stays.
    if (deny && removeSeatDenies(data.permissions, seatRows, label, log, { report })) changed = true;
    if (rekeyOverrides(data, renamed, log, label)) changed = true;

    // enabledMcpjsonServers: an earlier release pre-approved the .mcp.json servers it registered. The stack registers
    // none since 2.10.1, so the names it wrote leave (`mcpOff` - a name the user's own .mcp.json row holds is not
    // passed): a leftover entry names a server that no longer exists - dead config that reads like a working knob.
    // A list this run empties goes; the user's own entries stay. disabledMcpjsonServers the same: an engine left off was
    // registered AND named there. The stale-row pass runs it over settings.json too.
    const approvals = (obj: Settings, lab: string): boolean =>
    {
        let touched = false;
        for (const listKey of ['enabledMcpjsonServers', 'disabledMcpjsonServers'])
        {
            if (!Array.isArray(obj[listKey])) continue;
            const list = obj[listKey];
            let dropped = false;
            for (const name of mcpOff) if (list.includes(name))
            { list.splice(list.indexOf(name), 1); touched = dropped = true; log(`  ${lab}: dropped ${listKey} entry ${name} (no longer registered here)`); }
            if (dropped && !list.length) delete obj[listKey];
            // Every release before 2.10.1 created enabledMcpjsonServers on each write, an empty one on the plugin route, so on
            // the first update past the retirement an empty list is the stack's and goes, as uninstall takes it. An empty
            // disabledMcpjsonServers was never the stack's (R116), so it stays.
            else if (!dropped && !list.length && dropEmptyApprovals && listKey === 'enabledMcpjsonServers')
            { delete obj[listKey]; touched = true; log(`  ${lab}: dropped the empty enabledMcpjsonServers list an earlier release created`); }
        }
        return touched;
    };
    if (approvals(data, label)) changed = true;

    // The git preferences forbid AI attribution; the `attribution` setting enforces it. Key by key and add-only:
    // a value the project set stays, and at local scope a settings.json value is never hidden by a seed.
    const attrBefore = plain(data.attribution) ? Object.keys(data.attribution) : [];
    if (attribution && (data.attribution === undefined || (data.attribution && typeof data.attribution === 'object' && !Array.isArray(data.attribution))))
    {
        const inherited = attribution.inherited && typeof attribution.inherited === 'object' ? attribution.inherited : {};
        const seeded = [];
        for (const [key, value] of ATTRIBUTION_OFF)
        {
            if ((data.attribution && Object.hasOwn(data.attribution, key)) || Object.hasOwn(inherited, key)) continue;
            (data.attribution ??= {})[key] = value;
            seeded.push(key);
        }
        if (seeded.length) { changed = true; log(`  ${label}: attribution off (${seeded.join(', ')}) - no AI attribution in commits or PRs`); }
    }
    // A seat dispatched with isolation 'worktree' branches from the REMOTE default branch unless
    // `worktree.baseRef` is "head" (code.claude.com/docs/en/worktrees), so it would build without the run's
    // own commits. Add-only, the attribution shape: a value the project set stays, other `worktree` keys
    // are kept, and at local scope a settings.json value is never hidden by a seed.
    const baseRefBefore = plain(data.worktree) && Object.hasOwn(data.worktree, 'baseRef');
    if (worktreeBase && (data.worktree === undefined || plain(data.worktree)))
    {
        const inherited = plain(worktreeBase.inherited) ? worktreeBase.inherited : {};
        if (!(data.worktree && Object.hasOwn(data.worktree, 'baseRef')) && !Object.hasOwn(inherited, 'baseRef'))
        {
            (data.worktree ??= {}).baseRef = 'head';
            changed = true;
            log(`  ${label}: worktree.baseRef head - an isolated seat's worktree branches from this HEAD, not the remote default branch`);
        }
    }
    // Claude Code lists a skill's description only while the listing fits 1% of the window; the stack raises it to 2%
    // (skill-budget.mts): add-only, so an older install gets it on its next run and a value the user set stays.
    const skillBudgetBefore = Object.hasOwn(data, SKILL_BUDGET_KEY);
    if (skillBudget && seedSkillBudget(data, skillBudget))
    {
        changed = true;
        log(`  ${label}: ${SKILL_BUDGET_KEY} ${String(data[SKILL_BUDGET_KEY])} - the skill listing keeps every stack description in a 200K window`);
    }
    // Ruling 10: the override rides applyEnv's overlay, so a rename or a retire reaches it and a flag's decision lands in it.
    const overlay = own;
    // The ledger row of a key in a file - under the name it had before this run's renames, when it was renamed. A file the
    // ledger holds no env for (no stamp, or one from before the ledger) leaves the reseed to the value match, as it was.
    const stackWrote = (fileLabel: string, key: string, value: unknown): boolean =>
    {
        const held = prior && prior.env ? prior.env : {};
        // A moved key's row sits under .variables; this run's own file reads both.
        const rows = held[fileLabel] || (vars && fileLabel === label && held['.variables'])
            ? { ...(held[fileLabel] || {}), ...(vars && fileLabel === label ? held['.variables'] || {} : {}) } : null;
        if (!rows) return true;
        const names = [key, ...(migrations.renames || []).filter(([, to]) => to === key).map(([from]) => from)];
        return names.some((n) => rows[n] === valueHash(value));
    };
    // A mode is never seeded into the file it is typed in: with no .variables to take a seed, the mode keys get none here.
    const childSeeds: ((key: string) => boolean) | null = childEnv ? (key) => !MOVED.has(key) || NEVER_CHAINED.has(key) || (childEnv.ignored || []).includes(key) : null;
    const noModeSeed = label === 'settings.local.json' && !vars;
    if (applyEnv((data.env ??= {}), { catalog, migrations, docsVersioning, docsPath, autoCompact, memory, hooksOff, hooksAnswered, hooksOffInputs: hooksOffInputs ? { ...hooksOffInputs, hashOf: valueHash } : null,
        renamedHooks: (renamed && renamed.hooks) || {}, inherited: inheritedEnv, overlay, log, label, overlayLabel: label, stackWrote,
        seeds: childSeeds || noModeSeed ? (key) => (!childSeeds || childSeeds(key)) && !(noModeSeed && MODE_KEYS.includes(key)) : null, seedLabel: vars ? (key) => (MOVED.has(key) || Object.hasOwn(fileValues, key) ? '.variables' : label) : null,
        chain: childEnv && childEnv.linked ? { values: memberEnv, ignored: childEnv.ignored || [] } : null }) && !vars) changed = true;
    // The seats route (`--seats-route`): written into this file's env, never removed, and ledgered by `writtenNow` below.
    if (routeKey && plain(data.env) && data.env[ROUTE_KEY] !== routeKey)
    {
        log(`  ${label} env: ${ROUTE_KEY} ${data.env[ROUTE_KEY] === undefined ? 'absent' : `'${data.env[ROUTE_KEY]}'`} -> '${routeKey}' (--seats-route)`);
        data.env[ROUTE_KEY] = routeKey;
        changed = true;
    }
    // D5: a decision for a key settings.local.json holds lands there, where it takes effect over .variables - said so.
    const overrides: Set<string> = new Set();
    const overridden = (key: string): void => { if (!overrides.has(key)) { overrides.add(key); log(`  variables: ${key} set in .claude/settings.local.json (it overrides .variables here)`); } };
    if (vars && overlay)
    {
        const decided: [string, Decision | null | undefined][] = [['ALFRED_CODE_AUTO_COMPACT', autoCompact], ['ALFRED_CODE_MEMORY', memory], ['ALFRED_CODE_DOCS_VERSIONING', docsVersioning]];
        for (const [key, flag] of decided)
            if (flag && flag.value && Object.hasOwn(overlay, key)) overridden(key);
    }
    // The auto-compact window per model: since mode commands v2 the windows are writeModes's alone (modes.mts refresh, after
    // this pass, from the mode file's ALFRED_CODE_AUTO_COMPACT). This pass only takes back a row an earlier release seeded and
    // ledgered here while it still holds that value; one the user changed is theirs and stays.
    const acwPrior: Rows | null = prior && prior.settings ? prior.settings[label] || {} : null;
    if (compactWindows && plain(data.modelSettings) && acwPrior)
    {
        const models = data.modelSettings;
        const held = (id: string): boolean =>
        {
            const entry = models[id];
            return plain(entry) && Object.hasOwn(entry, 'autoCompactWindow') && acwPrior[compactAt(id)] === valueHash(JSON.stringify(entry.autoCompactWindow));
        };
        const gone = Object.keys(models).filter(held);
        for (const id of gone)
        {
            const entry = models[id];
            if (!plain(entry)) continue;
            delete entry.autoCompactWindow;
            if (!Object.keys(entry).length) delete models[id];
        }
        if (!Object.keys(models).length) delete data.modelSettings;
        if (gone.length) { log(`  ${label}: autoCompactWindow removed for ${gone.join(', ')} - the stack wrote it and no longer seeds it here`); changed = true; }
    }
    // CUSTOM MEMORY (ALFRED_CODE_MEMORY=custom, applyEnv 3e): Claude Code's own memory off in this project's own file at every
    // scope, ledgered, so a switch back or an uninstall takes it back. A value the user set is theirs - kept, and named where it
    // works against the mode. The env as this run leaves it, the way the window pass reads it, the override first (Ruling 13).
    let memOwned = false;
    {
        const memPrior: Rows | null = prior && prior.settings ? prior.settings[label] || {} : null;
        const env = { ...memberEnv, ...(plain(inheritedEnv) ? inheritedEnv : {}), ...(plain(data.env) ? data.env : {}), ...(overlay || {}) };
        const custom = env.ALFRED_CODE_MEMORY === 'custom';
        const has = Object.hasOwn(data, 'autoMemoryEnabled');
        const ours = has && memPrior !== null && memPrior.autoMemoryEnabled === valueHash(JSON.stringify(data.autoMemoryEnabled));
        // A value of the user's own is named on the run that answers the question or drops the stack's row, not on every run.
        const say = Boolean(memory && memory.value) || Boolean(memPrior && Object.hasOwn(memPrior, 'autoMemoryEnabled'));
        if (custom && !has)
        {
            data.autoMemoryEnabled = false;
            memOwned = changed = true;
            log(`  ${label}: autoMemoryEnabled: false written - ALFRED_CODE_MEMORY is custom, so Claude's own memory is off and your ranked memory tool`
                + ' holds the lessons');
        }
        else if (custom && ours) memOwned = true;
        else if (custom && data.autoMemoryEnabled === true && say)
            log(`  ${label}: autoMemoryEnabled: true kept - yours; custom memory needs it off, so Claude's own memory stays on beside your memory tool`);
        else if (!custom && ours)
        {
            delete data.autoMemoryEnabled;
            changed = true;
            log(`  ${label}: autoMemoryEnabled: false removed - ALFRED_CODE_MEMORY is no longer custom, so Claude's own memory is back on`);
        }
        else if (!custom && data.autoMemoryEnabled === false && say)
            log(`  ${label}: autoMemoryEnabled: false kept - yours; native memory needs it on, so Claude's own memory stays off until you remove it`);
    }
    // R10: the ledger pass, over the env of each file this run writes, the deny lists and the wirings.
    // The route key and the hooks-off record have no catalog row: they join the release's keys here, so the ledger pass never prunes it.
    const releaseEnv = new Set([...catalog.map((r) => r.key), ROUTE_KEY, BY_STACK_KEY]);
    const writtenNow = routeKey ? { [ROUTE_KEY]: routeKey } : {};
    const priorEnv = (name: string): Rows | null => (prior && prior.env ? prior.env[name] || {} : null);
    const managedEnv: Record<string, Rows> = {};
    const kept = docsPath && docsPath.keep ? ['ALFRED_CODE_DOCS_PATH'] : [];
    // The moved keys' rows sit under .variables since the move: read with this file's, written back there below.
    const priorHere = vars && priorEnv(label) ? { ...priorEnv(label), ...priorEnv('.variables') } : priorEnv(label);
    const envShared = ledgerEnv({ name: label, env: data.env, before: envBefore, prior: priorHere, release: releaseEnv, seedsOf, written: writtenNow, kept, migrations, log });
    if (envShared.changed && !vars) changed = true;
    managedEnv[label] = envShared.managed;
    // R098: the keys this file held before the run, under the names the env pass renamed them to
    // What a failed .variables write keeps in this file: the stack's rows it held, and the rows the move carried out of
    // settings.json - those are in no other file now (final review finding 1).
    const heldKeys = new Set([...settingsHad].filter((k) => !own || !Object.hasOwn(own, k)).concat(Object.keys(take).filter(movable)).map(renamedTo));
    const moved = vars && variablesFile ? moveVariables({ vars, file: variablesFile, env: data.env, fileValues, MOVED, catalog, managedEnv, label, log,
        heldKeys, wait: keepOwn }) : [];
    // The override goes back as it was typed, in its place, with no ledger row; a key the env pass renamed goes last.
    const envNow = data.env ?? {};
    const placed = own && settingsEnvBefore !== null ? Object.keys(JSON.parse(settingsEnvBefore)).filter((k) => k in own || k in envNow) : [];
    if (own) data.env = { ...Object.fromEntries(placed.map((k) => [k])), ...data.env, ...own };
    if (vars)
    {
        if (settingsEnvBefore === null && plain(data.env) && !Object.keys(data.env).length) delete data.env;
        if ((data.env === undefined ? null : JSON.stringify(data.env)) !== settingsEnvBefore) changed = true;
    }
    const priorDeny = prior && prior.deny ? prior.deny : null;
    const ownDeny = (entry: string): boolean => denySpecs.includes(entry) || Boolean(stackSeat(entry));
    if (deny && priorDeny)
    {
        // Only an entry some release shipped: the stamp is project text, never a deny rule of the user's.
        const shippedGone = (x: DenyRow): boolean => x.file === label && !ownDeny(x.entry) && deny.includes(x.entry) && (ledger.shippedDeny || []).includes(x.entry);
        for (const d of priorDeny.filter(shippedGone))
        {
            deny.splice(deny.indexOf(d.entry), 1);
            changed = true;
            log(`  ${label}: deny ${d.entry} removed - the stack wrote it and this release no longer does`);
        }
    }
    // An entry already there is the stack's only when the ledger recorded it IN THIS FILE: the same string
    // recorded for the other file (a local-scope install's own, before a move) never claims the team's
    // copy (review finding 1). With no ledger a secret-file deny is never claimed - it may be the team's,
    // and a leftover after uninstall is harmless where a removed one is not (finding 6); the stack writes no seat row now.
    const managedDeny = deny ? deny.filter((entry) => !denyBefore.includes(entry)
        || (priorDeny ? priorDeny.some((d) => d.file === label && d.entry === entry) : false)).map((entry) => ({ file: label, entry }))
        : (priorDeny || []).filter((d) => d.file === label);
    // The release's wirings with the shell guards folded, plus the dispatcher row this run wrote (its
    // args name this selection's guards, which the release's own full row does not).
    const release = new Set([...releaseWirings(foldDispatchers(ledger.releaseHooks || hookSpecs)), ...releaseWirings(wired)]);
    const priorHooks = prior && prior.hooks ? prior.hooks : null;
    if (priorHooks)
    {
        const gone = unwireIds(data, new Set(priorHooks.filter((h) => h.file === label && !release.has(h.id)).map((h) => h.id)));
        for (const g of gone) log(`  ${label}: hook wiring ${g.hook} (${g.event}) removed - the stack wired it and this release no longer does`);
        if (gone.length) changed = true;
    }
    const managedHooks = wiringsOf(data.hooks).filter((w) => w.hook && (!wiredBefore.has(w.id)
        || (priorHooks ? priorHooks.some((h) => h.id === w.id) : release.has(w.id)))).map((w) => ({ file: label, hook: w.hook, id: w.id }));
    // The attribution keys: seeded this run, or listed at the value written (no ledger: at the seed value).
    const priorSettings: Rows | null = prior && prior.settings ? prior.settings[label] || {} : null;
    const managedAttr: Rows = {};
    if (plain(data.attribution))
        for (const [key, value] of ATTRIBUTION_OFF)
        {
            if (!Object.hasOwn(data.attribution, key)) continue;
            const at = `attribution.${key}`;
            const json = JSON.stringify(data.attribution[key]);
            if (!attrBefore.includes(key) || (priorSettings ? priorSettings[at] === valueHash(json) : json === JSON.stringify(value))) managedAttr[at] = valueHash(json);
        }
    // worktree.baseRef: seeded this run, or listed at the value written. No release before this one seeded
    // it, so a stamp with no ledger adopts nothing here.
    if (plain(data.worktree) && Object.hasOwn(data.worktree, 'baseRef'))
    {
        const json = JSON.stringify(data.worktree.baseRef);
        if (!baseRefBefore || (priorSettings && priorSettings['worktree.baseRef'] === valueHash(json))) managedAttr['worktree.baseRef'] = valueHash(json);
    }
    // The skill listing budget: seeded this run, or listed at the value written. No release before this one wrote it.
    if (Object.hasOwn(data, SKILL_BUDGET_KEY))
    {
        const json = JSON.stringify(data[SKILL_BUDGET_KEY]);
        if (!skillBudgetBefore || (priorSettings && priorSettings[SKILL_BUDGET_KEY] === valueHash(json))) managedAttr[SKILL_BUDGET_KEY] = valueHash(json);
    }
    // Claude's own memory switch, when the custom-memory pass above wrote it or holds the stack's row for it.
    if (memOwned) managedAttr.autoMemoryEnabled = valueHash(JSON.stringify(data.autoMemoryEnabled));
    const managed = { file: label, env: managedEnv, deny: managedDeny, hooks: managedHooks,
        settings: Object.keys(managedAttr).length ? { [label]: managedAttr } : {} };

    // C3 (R133 b): at local scope settings.json is never written, so an old key there cannot be re-keyed;
    // its value is set under the new name in THIS file - the deny half's shape - and the entry is named.
    if (inheritedOverrides && typeof inheritedOverrides === 'object' && !Array.isArray(inheritedOverrides))
    {
        // A part's old name (spec 5.2: a topic row) takes the same both-hold test over the old keys settings.json holds,
        // all at once, before any older plain spelling of the merged skill - the order the project-scope pass keeps.
        const topics = (renamed && renamed.topics) || {};
        const entries = Object.entries((renamed && renamed.skills) || {});
        const said = new Set();
        for (const [from, to] of [...entries.filter(([old]) => Object.hasOwn(topics, old)), ...entries.filter(([old]) => !Object.hasOwn(topics, old))])
        {
            const part = Object.hasOwn(topics, from);
            if (!Object.hasOwn(inheritedOverrides, from) || Object.hasOwn(inheritedOverrides, to) || (part && said.has(to))) continue;
            const mine = (data.skillOverrides && typeof data.skillOverrides === 'object' && !Array.isArray(data.skillOverrides)) ? data.skillOverrides : null;
            if (mine && Object.hasOwn(mine, to)) continue;
            if (data.skillOverrides !== undefined && !mine) break;
            const m = part ? mergedOverride(inheritedOverrides, to, renamed) : { carry: true, value: inheritedOverrides[from], olds: [from] };
            if (part) said.add(to);
            if (!m.carry)
            {
                const never = noPartSwitch(to, renamed);
                // an older plain spelling settings.json holds is set below, in this file, by the same loop
                const spelling = plainSpelling(inheritedOverrides, to, renamed);
                const takes = spelling && `${to} takes ${quoted(inheritedOverrides[spelling])} from ${spelling} in ${label}`;
                for (const old of m.olds)
                    log(never
                        ? `  !! ${label}: settings.json still names skillOverrides ${old} (${quoted(inheritedOverrides[old])}) - it has no key after the merge, ${to} has no per-part switch; ${takes || `nothing set in ${label}`}`
                        : `  ${label}: settings.json still names skillOverrides ${old} (${quoted(inheritedOverrides[old])}) - not carried, ${to} holds ${partsWord(to, renamed)} captures; ${takes || `nothing set in ${label} - a project-scope update applies the rule there`}`);
                continue;
            }
            (data.skillOverrides ??= {})[to] = m.value;
            changed = true;
            for (const old of m.olds)
                log(`  ${label}: settings.json still names skillOverrides ${old} - set as ${to} in ${label}; a local-scope run never writes settings.json, a project-scope update re-keys it`);
        }
    }
    // The run writes settings.local.json, but the stack's OWN stale rows may sit in the shared settings.json an older install
    // wrote: its hook wiring (a hook file this route no longer copies, run on every call), its 1.x env keys and a renamed
    // skill's skillOverrides key (Ruling 14). Those go or are re-keyed - by file name and by key, never a hook or key the
    // user wrote. Nothing is added to the shared file; an unreadable one is left as it is.
    if (sharedFile && sharedFile !== file && fs.existsSync(sharedFile))
    {
        let shared = null;
        let sharedText = null;
        try { ({ data: shared, text: sharedText } = readSettings(sharedFile)); }
        catch (err) { note(`${(err as Error).message} - its stale stack rows are not removed this run`); }
        if (shared)
        {
            const sharedName = path.basename(sharedFile);
            const before = JSON.stringify(shared);
            wireHooks(shared, [], retiredHooks);
            const priorShared = prior && prior.hooks ? prior.hooks.filter((h) => h.file === sharedName) : [];
            const releaseIds = new Set([...releaseWirings(foldDispatchers(ledger.releaseHooks || hookSpecs)), ...releaseWirings(wired)]);
            for (const g of unwireIds(shared, new Set(priorShared.filter((h) => !releaseIds.has(h.id)).map((h) => h.id))))
                log(`  ${sharedName}: hook wiring ${g.hook} (${g.event}) removed - the stack wired it and this release no longer does`);
            if (plain(shared.env))
            {
                renameEnv(shared.env, migrations, log, sharedName);
                retireAndReseed(shared.env, migrations, log, sharedName);
                respellHooksOff(shared.env, (renamed && renamed.hooks) || {}, log, sharedName);
            }
            if (!inheritedOverrides) rekeyOverrides(shared, renamed, log, sharedName);
            // At project and user scope the team file was the stack's until this stage: the docs step's removal, a retired
            // server's approval and a seat's deny row still reach what an older install left there.
            if (keepOwn && docsPath && docsPath.remove && plain(shared.env) && Object.hasOwn(shared.env, 'ALFRED_CODE_DOCS_PATH'))
            {
                log(`  ${sharedName} env: ALFRED_CODE_DOCS_PATH '${shared.env.ALFRED_CODE_DOCS_PATH}' removed (${docsPath.why})`);
                delete shared.env.ALFRED_CODE_DOCS_PATH;
            }
            if (keepOwn) approvals(shared, sharedName);
            if (keepOwn && removeSeatDenies(shared.permissions, seatRows, sharedName, log, { tidy: true, report }) && plain(shared.permissions) && !Object.keys(shared.permissions).length) delete shared.permissions;
            if (JSON.stringify(shared) !== before)
            {
                putFile(sharedFile, stringifyLike(shared, formatOf(sharedText)));
                log(`  ${sharedName}: the stack's stale rows removed (the stack writes ${label})`);
            }
        }
    }

    // The keys this file held before the run and no longer holds - each now in .variables (a renamed one under its new name).
    // What left a settings file for .variables: this file's own variables (at local scope) and the rows the move carried.
    if (putModesBack(data, managedEnv[label])) changed = true;
    const fromSettings = new Set([...[...settingsHad].filter((k) => !own || !Object.hasOwn(own, k)), ...Object.keys(take).filter(movable)]);
    // A key a migration retired on the way (3.11.0: ALFRED_CODE_AUTO_COMPACT=0) left the file but never reached .variables.
    const variablesMoved = moved.length ? [...fromSettings].filter((k) => !(plain(data.env) && Object.hasOwn(data.env, k)) && moved.includes(renamedTo(k))) : [];
    if (!changed) return { written: false, refused: false, managed, variablesMoved };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    putFile(file, stringifyLike(data, formatOf(fileText)));
    return { written: true, refused: false, managed, variablesMoved };
}
