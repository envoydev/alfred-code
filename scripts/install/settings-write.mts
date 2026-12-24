// The settings writer: one pass over a settings file - env, deny list, hooks - and the ledger rows it leaves.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import { valueHash } from './stamp-command.mts';
import { SKILL_BUDGET_KEY } from './skill-budget-constants.mts';
import { seedSkillBudget } from './skill-budget.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as modes from './modes.mts';
import * as variables from './variables.mts';
import { AGENTS_KEY } from '../../stack/hooks/layout-variables.mts';
import { AGENTS_MINE_REMOVE } from './agents-mine.mts';
import type { WriteOptions, Managed, Rows, Env, Decision, Log } from './settings-types.mts';
import { readSettings, putFile } from './settings-files.mts';
import { plain } from './settings-shape.mts';
import { applyEnv, ROUTE_KEY, renameEnv, retireAndReseed, respellHooksOff } from './settings-env.mts';
import { wiringsOf, specParts, ledgerEnv, releaseWirings, unwireIds } from './settings-ledger.mts';
import { foldDispatchers, ATTRIBUTION_OFF } from './settings-hook-table.mts';
import { hookCommand, wireHooks } from './settings-hooks.mts';
import { removeSeatDenies } from './settings-deny.mts';
import { rekeyOverrides, nameSkillRows, mergedOverride, noPartSwitch, plainSpelling, quoted, partsWord } from './settings-overrides.mts';
import { moveVariables, unfitValue } from './settings-variables.mts';
import { BY_STACK_KEY } from './hooks-off-constants.mts';
import type { SettingsWriteContext } from './settings-write-context.mts';
import { movable, seedsOf, stackSeed, renamedTo, approvals, stackWrote, childSeedsOf, overridden, held, memoryPass, priorEnv, shippedGone } from './settings-write-steps.mts';

// The lines held between the env pass and the variables.json move (see writeSettingsRun) are printed even when something throws in between.
export function writeSettings(opts: WriteOptions): { written: boolean, refused: boolean, managed?: Managed, variablesMoved?: string[] }
{
    const hold: { flush: (() => void) | null } = { flush: null };
    try { return writeSettingsRun(opts, hold); }
    finally { hold.flush?.(); }
}

function writeSettingsRun(opts: WriteOptions, hold: { flush: (() => void) | null }): { written: boolean, refused: boolean, managed?: Managed, variablesMoved?: string[] }
{
    const ctx = {} as SettingsWriteContext;
    const {
        file, hookSpecs = [], retiredHooks = [], retiredDeny = [],
        seatNames = [],
        docsPath = null, autoCompact = null, hooksOff, hooksAnswered = false, hooksOffInputs = null, renamed = null,
        inheritedOverrides = null, onDisk = undefined, sharedFile = null, attribution = null, worktreeBase = null, skillBudget = null, compactWindows = null,
        variablesFile = null, keepOwn = false, routeKey = null, note = () => {}, report = null,
        agentsMine = null, agentsTeam = false, heldUnread = false,
    } = opts;
    ctx.heldUnread = heldUnread;
    ({ denySpecs: ctx.denySpecs = [], mcpOff: ctx.mcpOff = [], dropEmptyApprovals: ctx.dropEmptyApprovals = false, catalog: ctx.catalog = [], migrations: ctx.migrations = {},
        docsVersioning: ctx.docsVersioning, memory: ctx.memory = null, agents: ctx.agents = null, inheritedEnv: ctx.inheritedEnv = null, ledger: ctx.ledger = {},
        childEnv: ctx.childEnv = null, carried: ctx.carried = {}, log: ctx.log = () => {} } = opts);
    // R10: the last run's ledger (null - no stamp, or one from before it: the fallback) and the hook
    // wirings the RELEASE writes, whatever this run's selection wires.
    ctx.prior = ctx.ledger.prior || null;
    // The seats whose `Agent(<core>:<seat>)` row is the stack's to remove: those named, and every old name a seat was renamed from.
    const seatRows = [...new Set([...seatNames, ...Object.keys((renamed && renamed.agents) || {})])];
    // M6: every log line names the file this run writes - settings.local.json at local scope.
    ctx.label = path.basename(file);
    let fileText;
    try { ({ data: ctx.data, text: fileText } = readSettings(file)); }
    catch (err) { note((err as Error).message); return { written: false, refused: true }; }
    // The mode block (modes.mts): the user's typed modes, out of every pass below and back in place before the write. A value
    // still at the stack's own ledger row that B1's reseed list corrects is corrected in place (a 2.12 seed of SCORER 0).
    const modeRows: Rows = (ctx.prior && ctx.prior.env && ctx.prior.env[ctx.label]) || {};
    const putModesBack = modes.setAside(ctx.data, ctx.label, (key, from, value) =>
    {
        const row = (ctx.migrations.reseed || []).find(([k, bad]) => k === key && bad === String(value));
        if (!row || modeRows[from] !== valueHash(value)) return value;
        ctx.log(`  ${ctx.label} env: ${key} reset to ${row[2]} (the stack's old seed)`);
        return row[2];
    });
    // THE MOVE (workspace roles and variables, D5): `variablesFile` is the project's variables.json where this run keeps the
    // stack's variables - null keeps them in this file, as before 3.0.0 (git ignores the data root, a local-scope run over
    // a tracked file, a caller that names none). The file's values join the env every pass below reads, the file winning
    // (D4 step 3 over 4), so the seeds, the migrations and the window and memory passes see one view; after them the
    // moved keys leave this file for variables.json, each only once it reads back equal (the one-way gate).
    ctx.vars = variablesFile ? variables : null;
    const { VARIABLE_KEYS, MODE_KEYS } = layout;
    ctx.NEVER_CHAINED = layout.MEMBER_NEVER;
    ctx.MOVED = new Set(VARIABLE_KEYS);
    ctx.renameFrom = new Set((ctx.migrations.renames || []).filter(([, to]) => ctx.MOVED.has(to)).map(([from]) => from));
    // A key retired whatever its value is read from variables.json too, so the retire pass drops it and the move writes the line
    // out (complexity stage 1 B9: ALFRED_CODE_FORGE_WATCH, seeded there since 3.0.0).
    const retiredAny = new Set((ctx.migrations.retired || []).filter(([, onlyWhen]) => onlyWhen === null || onlyWhen === undefined).map(([key]) => key));
    const settingsEnvBefore = ctx.data.env === undefined ? null : JSON.stringify(ctx.data.env);
    ctx.settingsEnv = plain(ctx.data.env) ? ctx.data.env : {};
    const settingsHad = new Set(Object.keys(ctx.settingsEnv).filter((k) => movable(ctx, k)));
    // The developer's own value this run removes has not moved anywhere, and a write that fails must not keep it.
    const removedMine = (k: string): boolean => agentsMine === AGENTS_MINE_REMOVE && k === AGENTS_KEY;
    // Ruling 12: at project and user scope a variable this file held is this machine's own override - set aside, it rides
    // the env pass as its overlay and goes back in place below, never ledgered and never moved. A seed still at the row the
    // stack ledgered here (a variables.json the run could not use) is the stack's own and moves - final review finding 2. A key
    // the move carried is not: its row was settings.json's until this run, and the value this file holds is the user's.
    ctx.hereRows = (ctx.prior && ctx.prior.env && ctx.prior.env[ctx.label]) || {};
    const mine = [...settingsHad].filter((k) => !stackSeed(ctx, k));
    let own = keepOwn && ctx.vars && mine.length ? Object.fromEntries(mine.map((k) => [k, ctx.settingsEnv[k]])) : null;
    for (const key of own ? mine : []) delete ctx.settingsEnv[key];
    const fileValues: Env = {};
    if (ctx.vars && variablesFile && (ctx.data.env === undefined || plain(ctx.data.env)))
    {
        for (const [key, value] of Object.entries(ctx.vars.read(variablesFile).values)) if (movable(ctx, key) || retiredAny.has(key)) fileValues[key] = value;
        // The loader's order (D4): settings.local.json over variables.json - so a local-scope run's own file keeps a value
        // typed there, and the move carries the value every reader already saw.
        if (Object.keys(fileValues).length) ctx.data.env = { ...fileValues, ...(ctx.data.env || {}) };
    }
    // The env rows the move took out of settings.json (moveToLocal), under the file's own and variables.json's values - but not a
    // row whose name, or the name a rename gives it, settings.json still holds: that value is the user's and applies.
    ctx.renameTo = new Map((ctx.migrations.renames || []).map(([from, to]) => [from, to]));
    const typed = plain(ctx.inheritedEnv) ? ctx.inheritedEnv : {};
    const take = { ...ctx.carried };
    for (const key of Object.keys(take).filter((k) => Object.hasOwn(typed, renamedTo(ctx, k))))
    {
        ctx.log(`  ${ctx.label} env: ${key} not carried - settings.json holds ${renamedTo(ctx, key)}, which applies`);
        delete take[key];
    }
    if (Object.keys(take).length && (ctx.data.env === undefined || plain(ctx.data.env))) ctx.data.env = { ...take, ...(ctx.data.env || {}) };
    const envBefore = plain(ctx.data.env) ? { ...ctx.data.env } : {};
    // The members' values (D4 step 5) sit under every own layer when the passes below read the windows and the memory switch.
    ctx.memberEnv = ctx.childEnv && plain(ctx.childEnv.memberEnv) ? ctx.childEnv.memberEnv : {};
    // A joined child (workspace.mts envPlan): a copy a 2.12 child kept of an inherited value goes - the chain gives it the
    // same value (D4 step 5) - and so do the part entries of its HOOKS_OFF a member's settings hold, which D4 merges back.
    if (ctx.childEnv && plain(ctx.data.env))
    {
        for (const key of ctx.childEnv.copies || []) if (Object.hasOwn(ctx.data.env, key))
        { delete ctx.data.env[key]; ctx.log(`  ${ctx.label} env: ${key} removed - a copy of the value the workspace gives this project`); }
        for (const key of ctx.childEnv.seeds || []) if (Object.hasOwn(ctx.data.env, key))
        { delete ctx.data.env[key]; ctx.log(`  ${ctx.label} env: ${key} removed - a stack seed, so the workspace's value reaches this project`); }
        const drop = new Set(ctx.childEnv.hooksOffDrop || []);
        const off = ctx.data.env.ALFRED_CODE_HOOKS_OFF;
        if (drop.size && typeof off === 'string')
        {
            const now = off.split(',').map((e) => e.trim()).filter((e) => e && !drop.has(e)).join(',');
            if (now !== off) { ctx.data.env.ALFRED_CODE_HOOKS_OFF = now; ctx.log(`  ${ctx.label} env: ALFRED_CODE_HOOKS_OFF = ${now || '(empty)'} - ${[...drop].join(', ')} come from the workspace at load`); }
        }
    }
    const denyBefore = plain(ctx.data.permissions) && Array.isArray(ctx.data.permissions.deny) ? [...ctx.data.permissions.deny] : [];
    const wiredBefore = new Set(wiringsOf(ctx.data.hooks).map((w) => w.id));

    // The shell and file guards' rows fold into one dispatcher row each, naming a strict subset in its args.
    const wired = foldDispatchers(hookSpecs, { listGuards: true });
    const specs = wired.map((row) =>
    {
        const parts = specParts(row);
        const [fileName = '', matcher = '', args = ''] = String(parts.file ?? row).split('::').concat(['', '']);
        return { matcher: parts.matcher ?? matcher, ...hookCommand(parts.file ?? fileName, parts.args ?? args) };
    }).filter((s) => s.matcher);

    ctx.changed = wireHooks(ctx.data, specs, retiredHooks);

    // permissions.deny: union-merge the secret-file Read blocks, preserving any the project set. A `permissions` that is
    // not an object, or a `deny` that is not a list, is the user's (R070, final review I2 - it threw, or a null was
    // replaced): named, left as it is, and no deny pass below touches this file; its ledger rows stand as recorded.
    const permsNotObject = Object.hasOwn(ctx.data, 'permissions') && !plain(ctx.data.permissions);
    const denyRefused = permsNotObject || (plain(ctx.data.permissions) && Object.hasOwn(ctx.data.permissions, 'deny') && !Array.isArray(ctx.data.permissions.deny));
    if (denyRefused) note(`${ctx.label}: ${permsNotObject ? 'permissions is not an object' : 'permissions.deny is not a list'} - left as it is; no deny entry is written to it this run`);
    ctx.deny = denyRefused ? null : ((ctx.data.permissions ??= {}).deny ??= []);
    if (ctx.deny) for (const rule of ctx.denySpecs) if (!ctx.deny.includes(rule)) { ctx.deny.push(rule); ctx.changed = true; }
    // Entries this stack once wrote and no longer does: drop exactly those strings, so an update
    // clears what an older install seeded. A project's own entry is never touched.
    if (ctx.deny) for (const rule of [...ctx.deny]) if (retiredDeny.includes(rule))
    { ctx.deny.splice(ctx.deny.indexOf(rule), 1); ctx.changed = true; ctx.log(`  ${ctx.label}: dropped retired deny entry ${rule}`); }
    // No seat is denied: every seat is a project copy, and an unpicked one has none. The `Agent(alfred-code:<seat>)` rows an
    // older install wrote - for a seat this release ships, retired or renamed (`seatNames`) - go, ledgered or not; a row naming
    // any other seat, and every other permission row, is the user's and stays.
    if (ctx.deny && removeSeatDenies(ctx.data.permissions, seatRows, ctx.label, ctx.log, { report })) ctx.changed = true;
    if (rekeyOverrides(ctx.data, renamed, ctx.log, ctx.label, onDisk)) ctx.changed = true;
    nameSkillRows(ctx.data, renamed, ctx.log, ctx.label, onDisk);

    if (approvals(ctx, ctx.data, ctx.label)) ctx.changed = true;

    // The git preferences forbid AI attribution; the `attribution` setting enforces it. Key by key and add-only:
    // a value the project set stays, and at local scope a settings.json value is never hidden by a seed.
    const attrBefore = plain(ctx.data.attribution) ? Object.keys(ctx.data.attribution) : [];
    if (attribution && (ctx.data.attribution === undefined || (ctx.data.attribution && typeof ctx.data.attribution === 'object' && !Array.isArray(ctx.data.attribution))))
    {
        const inherited = attribution.inherited && typeof attribution.inherited === 'object' ? attribution.inherited : {};
        const seeded = [];
        for (const [key, value] of ATTRIBUTION_OFF)
        {
            if ((ctx.data.attribution && Object.hasOwn(ctx.data.attribution, key)) || Object.hasOwn(inherited, key)) continue;
            (ctx.data.attribution ??= {})[key] = value;
            seeded.push(key);
        }
        if (seeded.length) { ctx.changed = true; ctx.log(`  ${ctx.label}: attribution off (${seeded.join(', ')}) - no AI attribution in commits or PRs`); }
    }
    // A seat dispatched with isolation 'worktree' branches from the REMOTE default branch unless
    // `worktree.baseRef` is "head" (code.claude.com/docs/en/worktrees), so it would build without the run's
    // own commits. Add-only, the attribution shape: a value the project set stays, other `worktree` keys
    // are kept, and at local scope a settings.json value is never hidden by a seed.
    const baseRefBefore = plain(ctx.data.worktree) && Object.hasOwn(ctx.data.worktree, 'baseRef');
    if (worktreeBase && (ctx.data.worktree === undefined || plain(ctx.data.worktree)))
    {
        const inherited = plain(worktreeBase.inherited) ? worktreeBase.inherited : {};
        if (!(ctx.data.worktree && Object.hasOwn(ctx.data.worktree, 'baseRef')) && !Object.hasOwn(inherited, 'baseRef'))
        {
            (ctx.data.worktree ??= {}).baseRef = 'head';
            ctx.changed = true;
            ctx.log(`  ${ctx.label}: worktree.baseRef head - an isolated seat's worktree branches from this HEAD, not the remote default branch`);
        }
    }
    // Claude Code lists a skill's description only while the listing fits 1% of the window; the stack raises it to 2%
    // (skill-budget.mts): add-only, so an older install gets it on its next run and a value the user set stays.
    const skillBudgetBefore = Object.hasOwn(ctx.data, SKILL_BUDGET_KEY);
    if (skillBudget && seedSkillBudget(ctx.data, skillBudget))
    {
        ctx.changed = true;
        ctx.log(`  ${ctx.label}: ${SKILL_BUDGET_KEY} ${String(ctx.data[SKILL_BUDGET_KEY])} - the skill listing keeps every stack description in a 200K window`);
    }
    // Ruling 10: the override rides applyEnv's overlay, so a rename or a retire reaches it and a flag's decision lands in it.
    // --agents-mine needs one even where this file held no stack variable: the env below is the merged view, whose agents key is
    // the team file's, so a write there would reach the team and a removal would take the team's key.
    if (agentsMine && own === null && keepOwn && ctx.vars) own = {};
    ctx.overlay = own;
    // A mode is never seeded into the file it is typed in: with no variables.json to take a seed, the mode keys get none here.
    const childSeeds: ((key: string) => boolean) | null = ctx.childEnv ? (key) => childSeedsOf(ctx, key) : null;
    const noModeSeed = ctx.label === 'settings.local.json' && !ctx.vars;
    // Every line from here to the move is held, in order, and printed after the move: the lines naming variables.json (a key seeded, renamed or moved into it) are
    // dropped when the write did not happen, and every other line keeps the place it always had.
    const realLog = ctx.log;
    const heldOut: Array<[string, boolean]> = [];
    const varsLine = ctx.vars && variablesFile ? `  ${path.basename(variablesFile)} env:` : null;
    // Where the move did not happen (a throw before it, or a write that did not land) the lines naming variables.json are dropped; every other line is printed in its place.
    let moveWrote = false;
    const flush = (): void => { ctx.log = realLog; hold.flush = null; for (const [line, named] of heldOut.splice(0)) if (!named || moveWrote) realLog(line); };
    if (varsLine) { ctx.log = (line: string) => { heldOut.push([line, line.startsWith(varsLine)]); }; hold.flush = flush; }
    if (applyEnv((ctx.data.env ??= {}), { catalog: ctx.catalog, migrations: ctx.migrations, docsVersioning: ctx.docsVersioning, docsPath, autoCompact, memory: ctx.memory, agents: ctx.agents, agentsMine, agentsTeam, hooksOff, hooksAnswered, hooksOffInputs: hooksOffInputs ? { ...hooksOffInputs, hashOf: valueHash } : null,
        renamedHooks: (renamed && renamed.hooks) || {}, inherited: ctx.inheritedEnv, overlay: ctx.overlay, log: ctx.log, label: ctx.label, overlayLabel: ctx.label, stackWrote: (fileLabel: string, key: string, value: unknown) => stackWrote(ctx, fileLabel, key, value),
        // Over an unread variables file no variable takes its default: seeded here it would outrank the value that file holds.
        seeds: childSeeds || noModeSeed || heldUnread ? (key) => (!childSeeds || childSeeds(key)) && !(noModeSeed && MODE_KEYS.includes(key)) && !(heldUnread && ctx.MOVED.has(key)) : null, seedLabel: ctx.vars ? (key) => (ctx.MOVED.has(key) || Object.hasOwn(fileValues, key) ? path.basename(variablesFile!) : ctx.label) : null,
        chain: ctx.childEnv && ctx.childEnv.linked ? { values: ctx.memberEnv, ignored: ctx.childEnv.ignored || [] } : null }) && !ctx.vars) ctx.changed = true;
    // The seats route (`--seats-route`): written into this file's env, never removed, and ledgered by `writtenNow` below.
    if (routeKey && plain(ctx.data.env) && ctx.data.env[ROUTE_KEY] !== routeKey)
    {
        ctx.log(`  ${ctx.label} env: ${ROUTE_KEY} ${ctx.data.env[ROUTE_KEY] === undefined ? 'absent' : `'${ctx.data.env[ROUTE_KEY]}'`} -> '${routeKey}' (--seats-route)`);
        ctx.data.env[ROUTE_KEY] = routeKey;
        ctx.changed = true;
    }
    // D5: a decision for a key settings.local.json holds lands there, where it takes effect over variables.json - said so.
    ctx.overrides = new Set();
    if (ctx.vars && ctx.overlay)
    {
        const decided: [string, Decision | null | undefined][] = [['ALFRED_CODE_AUTO_COMPACT', autoCompact], ['ALFRED_CODE_MEMORY', ctx.memory], ['ALFRED_CODE_AGENTS', ctx.agents], ['ALFRED_CODE_DOCS_VERSIONING', ctx.docsVersioning]];
        for (const [key, flag] of decided)
            if (flag && flag.value && Object.hasOwn(ctx.overlay, key) && !(agentsTeam && key === AGENTS_KEY)) overridden(ctx, key, variablesFile);
    }
    // The auto-compact window per model: since mode commands v2 the windows are writeModes's alone (modes.mts refresh, after
    // this pass, from the mode file's ALFRED_CODE_AUTO_COMPACT). This pass only takes back a row an earlier release seeded and
    // ledgered here while it still holds that value; one the user changed is theirs and stays.
    ctx.acwPrior = ctx.prior && ctx.prior.settings ? ctx.prior.settings[ctx.label] || {} : null;
    if (compactWindows && plain(ctx.data.modelSettings) && ctx.acwPrior)
    {
        const models = ctx.data.modelSettings;
        const gone = Object.keys(models).filter((id) => held(ctx, models, id));
        for (const id of gone)
        {
            const entry = models[id];
            if (!plain(entry)) continue;
            delete entry.autoCompactWindow;
            if (!Object.keys(entry).length) delete models[id];
        }
        if (!Object.keys(models).length) delete ctx.data.modelSettings;
        if (gone.length) { ctx.log(`  ${ctx.label}: autoCompactWindow removed for ${gone.join(', ')} - the stack wrote it and no longer seeds it here`); ctx.changed = true; }
    }
    // CUSTOM MEMORY (ALFRED_CODE_MEMORY=custom): memoryPass, settings-write-steps.mts.
    ctx.memOwned = false;
    memoryPass(ctx);
    // R10: the ledger pass, over the env of each file this run writes, the deny lists and the wirings.
    // The route key and the hooks-off record have no catalog row: they join the release's keys here, so the ledger pass never prunes it.
    const releaseEnv = new Set([...ctx.catalog.map((r) => r.key), ROUTE_KEY, BY_STACK_KEY]);
    const writtenNow = routeKey ? { [ROUTE_KEY]: routeKey } : {};
    const managedEnv: Record<string, Rows> = {};
    const kept = docsPath && docsPath.keep ? ['ALFRED_CODE_DOCS_PATH'] : [];
    // The moved keys' rows sit under the variables ledger label since the move: read with this file's, written back there below.
    const priorHere = ctx.vars && priorEnv(ctx, ctx.label) ? { ...priorEnv(ctx, ctx.label), ...priorEnv(ctx, layout.VARIABLES_LEDGER) } : priorEnv(ctx, ctx.label);
    const envShared = ledgerEnv({ name: ctx.label, env: ctx.data.env, before: envBefore, prior: priorHere, release: releaseEnv, seedsOf: (key: string) => seedsOf(ctx, key), written: writtenNow, kept, migrations: ctx.migrations, log: ctx.log, labelOf: (key: string) => (ctx.vars && variablesFile && ctx.MOVED.has(key) && !unfitValue(ctx.data.env?.[key]) ? path.basename(variablesFile) : ctx.label) });
    if (envShared.changed && !ctx.vars) ctx.changed = true;
    // A developer's own choice is never the stack's row (D8). Where the variables file is this run's to write, the row under this
    // label is the team key's and moves with it below.
    if (agentsTeam && !ctx.vars) delete envShared.managed[AGENTS_KEY];
    managedEnv[ctx.label] = envShared.managed;
    // R098: the keys this file held before the run, under the names the env pass renamed them to
    // What a failed variables.json write keeps in this file: the stack's rows it held, and the rows the move carried out of
    // settings.json - those are in no other file now (final review finding 1).
    const heldKeys = new Set([...settingsHad].filter((k) => !removedMine(k) && (!own || !Object.hasOwn(own, k))).concat(Object.keys(take).filter((k) => movable(ctx, k))).map((k) => renamedTo(ctx, k)));
    const outcome = { unwritten: false };
    const moved = ctx.vars && variablesFile ? moveVariables({ vars: ctx.vars, file: variablesFile, env: ctx.data.env, fileValues, MOVED: ctx.MOVED, catalog: ctx.catalog, managedEnv, label: ctx.label, log: ctx.log,
        heldKeys, wait: keepOwn, refuseTracked: !keepOwn, unread: heldUnread, outcome }) : [];
    moveWrote = !outcome.unwritten;
    flush();
    // The override goes back as it was typed, in its place, with no ledger row; a key the env pass renamed goes last.
    const envNow = ctx.data.env ?? {};
    const placed = own && settingsEnvBefore !== null ? Object.keys(JSON.parse(settingsEnvBefore)).filter((k) => k in own || k in envNow) : [];
    if (own) ctx.data.env = { ...Object.fromEntries(placed.map((k) => [k])), ...ctx.data.env, ...own };
    if (ctx.vars)
    {
        if (settingsEnvBefore === null && plain(ctx.data.env) && !Object.keys(ctx.data.env).length) delete ctx.data.env;
        if ((ctx.data.env === undefined ? null : JSON.stringify(ctx.data.env)) !== settingsEnvBefore) ctx.changed = true;
    }
    const priorDeny = ctx.prior && ctx.prior.deny ? ctx.prior.deny : null;
    if (ctx.deny && priorDeny)
    {
        // Only an entry some release shipped: the stamp is project text, never a deny rule of the user's.
        for (const d of priorDeny.filter((x) => shippedGone(ctx, x)))
        {
            ctx.deny.splice(ctx.deny.indexOf(d.entry), 1);
            ctx.changed = true;
            ctx.log(`  ${ctx.label}: deny ${d.entry} removed - the stack wrote it and this release no longer does`);
        }
    }
    // An entry already there is the stack's only when the ledger recorded it IN THIS FILE: the same string
    // recorded for the other file (a local-scope install's own, before a move) never claims the team's
    // copy (review finding 1). With no ledger a secret-file deny is never claimed - it may be the team's,
    // and a leftover after uninstall is harmless where a removed one is not (finding 6); the stack writes no seat row now.
    const managedDeny = ctx.deny ? ctx.deny.filter((entry) => !denyBefore.includes(entry)
        || (priorDeny ? priorDeny.some((d) => d.file === ctx.label && d.entry === entry) : false)).map((entry) => ({ file: ctx.label, entry }))
        : (priorDeny || []).filter((d) => d.file === ctx.label);
    // The release's wirings with the shell guards folded, plus the dispatcher row this run wrote (its
    // args name this selection's guards, which the release's own full row does not).
    const release = new Set([...releaseWirings(foldDispatchers(ctx.ledger.releaseHooks || hookSpecs)), ...releaseWirings(wired)]);
    const priorHooks = ctx.prior && ctx.prior.hooks ? ctx.prior.hooks : null;
    if (priorHooks)
    {
        const gone = unwireIds(ctx.data, new Set(priorHooks.filter((h) => h.file === ctx.label && !release.has(h.id)).map((h) => h.id)));
        for (const g of gone) ctx.log(`  ${ctx.label}: hook wiring ${g.hook} (${g.event}) removed - the stack wired it and this release no longer does`);
        if (gone.length) ctx.changed = true;
    }
    const managedHooks = wiringsOf(ctx.data.hooks).filter((w) => w.hook && (!wiredBefore.has(w.id)
        || (priorHooks ? priorHooks.some((h) => h.id === w.id) : release.has(w.id)))).map((w) => ({ file: ctx.label, hook: w.hook, id: w.id }));
    // The attribution keys: seeded this run, or listed at the value written (no ledger: at the seed value).
    const priorSettings: Rows | null = ctx.prior && ctx.prior.settings ? ctx.prior.settings[ctx.label] || {} : null;
    const managedAttr: Rows = {};
    if (plain(ctx.data.attribution))
        for (const [key, value] of ATTRIBUTION_OFF)
        {
            if (!Object.hasOwn(ctx.data.attribution, key)) continue;
            const at = `attribution.${key}`;
            const json = JSON.stringify(ctx.data.attribution[key]);
            if (!attrBefore.includes(key) || (priorSettings ? priorSettings[at] === valueHash(json) : json === JSON.stringify(value))) managedAttr[at] = valueHash(json);
        }
    // worktree.baseRef: seeded this run, or listed at the value written. No release before this one seeded
    // it, so a stamp with no ledger adopts nothing here.
    if (plain(ctx.data.worktree) && Object.hasOwn(ctx.data.worktree, 'baseRef'))
    {
        const json = JSON.stringify(ctx.data.worktree.baseRef);
        if (!baseRefBefore || (priorSettings && priorSettings['worktree.baseRef'] === valueHash(json))) managedAttr['worktree.baseRef'] = valueHash(json);
    }
    // The skill listing budget: seeded this run, or listed at the value written. No release before this one wrote it.
    if (Object.hasOwn(ctx.data, SKILL_BUDGET_KEY))
    {
        const json = JSON.stringify(ctx.data[SKILL_BUDGET_KEY]);
        if (!skillBudgetBefore || (priorSettings && priorSettings[SKILL_BUDGET_KEY] === valueHash(json))) managedAttr[SKILL_BUDGET_KEY] = valueHash(json);
    }
    // Claude's own memory switch, when the custom-memory pass above wrote it or holds the stack's row for it.
    if (ctx.memOwned) managedAttr.autoMemoryEnabled = valueHash(JSON.stringify(ctx.data.autoMemoryEnabled));
    const managed = { file: ctx.label, env: managedEnv, deny: managedDeny, hooks: managedHooks,
        settings: Object.keys(managedAttr).length ? { [ctx.label]: managedAttr } : {} };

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
            const mine = (ctx.data.skillOverrides && typeof ctx.data.skillOverrides === 'object' && !Array.isArray(ctx.data.skillOverrides)) ? ctx.data.skillOverrides : null;
            // No key for the project's own skill: the shared file is not this run's to clean, so nothing more is said.
            if ((mine && Object.hasOwn(mine, to)) || onDisk?.own(to) || onDisk?.had?.(to)) continue;
            if (ctx.data.skillOverrides !== undefined && !mine) break;
            const m = part ? mergedOverride(inheritedOverrides, to, renamed) : { carry: true, value: inheritedOverrides[from], olds: [from] };
            if (part) said.add(to);
            if (!m.carry)
            {
                const never = noPartSwitch(to, renamed);
                // an older plain spelling settings.json holds is set below, in this file, by the same loop
                const spelling = plainSpelling(inheritedOverrides, to, renamed);
                const takes = spelling && `${to} takes ${quoted(inheritedOverrides[spelling])} from ${spelling} in ${ctx.label}`;
                for (const old of m.olds)
                    ctx.log(never
                        ? `  !! ${ctx.label}: settings.json still names skillOverrides ${old} (${quoted(inheritedOverrides[old])}) - it has no key after the merge, ${to} has no per-part switch; ${takes || `nothing set in ${ctx.label}`}`
                        : `  ${ctx.label}: settings.json still names skillOverrides ${old} (${quoted(inheritedOverrides[old])}) - not carried, ${to} holds ${partsWord(to, renamed)} parts; ${takes || `nothing set in ${ctx.label} - a project-scope update applies the rule there`}`);
                continue;
            }
            (ctx.data.skillOverrides ??= {})[to] = m.value;
            ctx.changed = true;
            for (const old of m.olds)
                ctx.log(`  ${ctx.label}: settings.json still names skillOverrides ${old} - set as ${to} in ${ctx.label}; a local-scope run never writes settings.json, a project-scope update re-keys it`);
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
            const priorShared = ctx.prior && ctx.prior.hooks ? ctx.prior.hooks.filter((h) => h.file === sharedName) : [];
            const releaseIds = new Set([...releaseWirings(foldDispatchers(ctx.ledger.releaseHooks || hookSpecs)), ...releaseWirings(wired)]);
            for (const g of unwireIds(shared, new Set(priorShared.filter((h) => !releaseIds.has(h.id)).map((h) => h.id))))
                ctx.log(`  ${sharedName}: hook wiring ${g.hook} (${g.event}) removed - the stack wired it and this release no longer does`);
            if (plain(shared.env))
            {
                renameEnv(shared.env, ctx.migrations, ctx.log, sharedName);
                retireAndReseed(shared.env, ctx.migrations, ctx.log, sharedName);
                respellHooksOff(shared.env, (renamed && renamed.hooks) || {}, ctx.log, sharedName);
            }
            if (!inheritedOverrides) rekeyOverrides(shared, renamed, ctx.log, sharedName, onDisk);
            nameSkillRows(shared, renamed, ctx.log, sharedName, onDisk);
            // At project and user scope the team file was the stack's until this stage: the docs step's removal, a retired
            // server's approval and a seat's deny row still reach what an older install left there.
            if (keepOwn && docsPath && docsPath.remove && plain(shared.env) && Object.hasOwn(shared.env, 'ALFRED_CODE_DOCS_PATH'))
            {
                ctx.log(`  ${sharedName} env: ALFRED_CODE_DOCS_PATH '${shared.env.ALFRED_CODE_DOCS_PATH}' removed (${docsPath.why})`);
                delete shared.env.ALFRED_CODE_DOCS_PATH;
            }
            if (keepOwn) approvals(ctx, shared, sharedName);
            if (keepOwn && removeSeatDenies(shared.permissions, seatRows, sharedName, ctx.log, { tidy: true, report }) && plain(shared.permissions) && !Object.keys(shared.permissions).length) delete shared.permissions;
            if (JSON.stringify(shared) !== before)
            {
                putFile(sharedFile, stringifyLike(shared, formatOf(sharedText)));
                ctx.log(`  ${sharedName}: the stack's stale rows removed (the stack writes ${ctx.label})`);
            }
        }
    }

    // The keys this file held before the run and no longer holds - each now in variables.json (a renamed one under its new name).
    // What left a settings file for variables.json: this file's own variables (at local scope) and the rows the move carried.
    if (putModesBack(ctx.data, managedEnv[ctx.label])) ctx.changed = true;
    const fromSettings = new Set([...[...settingsHad].filter((k) => !removedMine(k) && (!own || !Object.hasOwn(own, k))), ...Object.keys(take).filter((k) => movable(ctx, k))]);
    // A key a migration retired on the way (3.11.0: ALFRED_CODE_AUTO_COMPACT=0) left the file but never reached variables.json.
    const variablesMoved = moved.length ? [...fromSettings].filter((k) => !(plain(ctx.data.env) && Object.hasOwn(ctx.data.env, k)) && moved.includes(renamedTo(ctx, k))) : [];
    if (!ctx.changed) return { written: false, refused: false, managed, variablesMoved };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    putFile(file, stringifyLike(ctx.data, formatOf(fileText)));
    return { written: true, refused: false, managed, variablesMoved };
}
