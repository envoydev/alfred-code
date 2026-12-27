// The settings writer: one pass over a settings file - env, deny list, hooks - and the ledger rows it leaves.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import { valueHash } from './stamp-command.mts';
import * as layout from '../../stack/hooks/layout.mts';
import * as variables from './variables.mts';
import { AGENTS_KEY } from '../../stack/hooks/layout-variables.mts';
import { AGENTS_MINE_REMOVE } from './agents-mine.mts';
import type { WriteOptions, WriteResult, Rows, Env, Decision } from './settings-types.mts';
import { readSettings, putFile } from './settings-files.mts';
import { SKILLS_ROUTE_KEY as ROUTE_KEY } from './plugins-constants.mts';
import { applyEnv } from './settings-env.mts';
import { wiringsOf, specParts, ledgerEnv, releaseWirings } from './settings-ledger.mts';
import { foldDispatchers } from './settings-hook-rows.mts';
import { hookCommand, wireHooks } from './settings-hooks.mts';
import { rekeyOverrides, nameSkillRows } from './settings-overrides.mts';
import { moveVariables, unfitValue } from './settings-variables.mts';
import { BY_STACK_KEY } from './hooks-off-constants.mts';
import type { SettingsWriteContext } from './settings-write-context.mts';
import { denyHeld, denyPass, ledgerDeny, ledgerHooks } from './settings-write-rules.mts';
import { managedSeeds, seedAttribution, seedListingBudget, seedWorktreeBase, seedsBefore } from './settings-write-seeds.mts';
import { carryInheritedOverrides, leaveSharedFile } from './settings-write-shared.mts';
import { approvals, childSeedsOf, dropSeededWindows, leaveMemberValues, memoryPass, movable, overridden, priorEnv, renamedTo, seedsOf, setModesAside, stackSeed, stackWrote, takeCarried } from './settings-write-steps.mts';
import { isPlainObject } from '../core/values.mts';

// The lines held between the env pass and the variables.json move (see writeSettingsRun) are printed even when something throws in between.
export function writeSettings(opts: WriteOptions): WriteResult
{
    const hold: { flush: (() => void) | null } = { flush: null };
    try { return writeSettingsRun(opts, hold); }
    finally { hold.flush?.(); }
}

function writeSettingsRun(opts: WriteOptions, hold: { flush: (() => void) | null }): WriteResult
{
    const {
        file, hookSpecs = [], retiredHooks = [], denySpecs = [], retiredDeny = [], seatNames = [], mcpOff = [], dropEmptyApprovals = false,
        catalog = [], migrations = {}, docsVersioning, docsPath = null, autoCompact = null, memory = null, agents = null, agentsMine = null, agentsTeam = false,
        heldUnread = false, hooksOff, hooksAnswered = false, hooksOffInputs = null, inheritedEnv = null, renamed = null, inheritedOverrides = null, onDisk = undefined,
        sharedFile = null, attribution = null, worktreeBase = null, skillBudget = null, compactWindows = null, ledger = {}, variablesFile = null, childEnv = null,
        keepOwn = false, carried = {}, routeKey = null, log = () => {}, note = () => {}, report = null,
    } = opts;
    let read;
    try { read = readSettings(file); }
    catch (err) { note((err as Error).message); return { written: false, refused: true }; }
    const { data, text: fileText } = read;
    // M6: every log line names the file this run writes - settings.local.json at local scope.
    const label = path.basename(file);
    // R10: the last run's ledger (null - no stamp, or one from before it: the fallback).
    const prior = ledger.prior || null;
    // The shell and file guards' rows fold into one dispatcher row each, naming a strict subset in its args.
    const wired = foldDispatchers(hookSpecs, { listGuards: true });
    const { MODE_KEYS } = layout;
    const MOVED: Set<string> = new Set(layout.VARIABLE_KEYS);
    const renames = migrations.renames || [];
    const ctx: SettingsWriteContext = {
        label, data, changed: false, log, note, report,
        catalog, migrations, renamed, onDisk, docsVersioning, memory, agents, denySpecs, mcpOff, dropEmptyApprovals,
        seatRows: [...new Set([...seatNames, ...Object.keys((renamed && renamed.agents) || {})])],
        ledger, prior,
        hereRows: (prior && prior.env && prior.env[label]) || {},
        // The release's wirings with the shell guards folded, plus the dispatcher row this run wrote (its
        // args name this selection's guards, which the release's own full row does not).
        releaseIds: new Set([...releaseWirings(foldDispatchers(ledger.releaseHooks || hookSpecs)), ...releaseWirings(wired)]),
        // THE MOVE (workspace roles and variables, D5): `variablesFile` is the project's variables.json where this run keeps the
        // stack's variables - null keeps them in this file, as before 3.0.0 (git ignores the data root, a local-scope run over
        // a tracked file, a caller that names none). The file's values join the env every pass below reads, the file winning
        // (D4 step 3 over 4), so the seeds, the migrations and the window and memory passes see one view; after them the
        // moved keys leave this file for variables.json, each only once it reads back equal (the one-way gate).
        vars: variablesFile ? variables : null,
        MOVED,
        renameFrom: new Set(renames.filter(([, to]) => MOVED.has(to)).map(([from]) => from)),
        renameTo: new Map(renames.map(([from, to]) => [from, to])),
        heldUnread,
        settingsEnv: isPlainObject(data.env) ? data.env : {},
        carried, childEnv,
        // The members' values (D4 step 5) sit under every own layer when the passes below read the windows and the memory switch.
        memberEnv: childEnv && isPlainObject(childEnv.memberEnv) ? childEnv.memberEnv : {},
        inheritedEnv,
        overlay: null,
        overrides: new Set(),
    };
    const putModesBack = setModesAside(ctx);
    // A key retired whatever its value is read from variables.json too, so the retire pass drops it and the move writes the line
    // out (complexity stage 1 B9: ALFRED_CODE_FORGE_WATCH, seeded there since 3.0.0).
    const retiredAny = new Set((ctx.migrations.retired || []).filter(([, onlyWhen]) => onlyWhen === null || onlyWhen === undefined).map(([key]) => key));
    const settingsEnvBefore = ctx.data.env === undefined ? null : JSON.stringify(ctx.data.env);
    const settingsHad = new Set(Object.keys(ctx.settingsEnv).filter((k) => movable(ctx, k)));
    // The developer's own value this run removes has not moved anywhere, and a write that fails must not keep it.
    const removedMine = (k: string): boolean => agentsMine === AGENTS_MINE_REMOVE && k === AGENTS_KEY;
    // Ruling 12: at project and user scope a variable this file held is this machine's own override - set aside, it rides
    // the env pass as its overlay and goes back in place below, never ledgered and never moved. A seed still at the row the
    // stack ledgered here (a variables.json the run could not use) is the stack's own and moves - final review finding 2. A key
    // the move carried is not: its row was settings.json's until this run, and the value this file holds is the user's.
    // The two experience values are one developer's at local scope too: nothing takes them out of this file.
    const mine = [...settingsHad].filter((k) => !stackSeed(ctx, k) && (keepOwn || layout.EXPERIENCE_KEYS.includes(k)));
    let own = ctx.vars && mine.length ? Object.fromEntries(mine.map((k) => [k, ctx.settingsEnv[k]])) : null;
    for (const key of own ? mine : []) delete ctx.settingsEnv[key];
    const fileValues: Env = {};
    if (ctx.vars && variablesFile && (ctx.data.env === undefined || isPlainObject(ctx.data.env)))
    {
        for (const [key, value] of Object.entries(ctx.vars.read(variablesFile).values)) if (movable(ctx, key) || retiredAny.has(key)) fileValues[key] = value;
        // The loader's order (D4): settings.local.json over variables.json - so a local-scope run's own file keeps a value
        // typed there, and the move carries the value every reader already saw.
        if (Object.keys(fileValues).length) ctx.data.env = { ...fileValues, ...(ctx.data.env || {}) };
    }
    const take = takeCarried(ctx);
    const envBefore = isPlainObject(ctx.data.env) ? { ...ctx.data.env } : {};
    leaveMemberValues(ctx);
    const denyBefore = denyHeld(ctx);
    const wiredBefore = new Set(wiringsOf(ctx.data.hooks).map((w) => w.id));

    const specs = wired.map((row) =>
    {
        const parts = specParts(row);
        const [fileName = '', matcher = '', args = ''] = String(parts.file ?? row).split('::').concat(['', '']);
        return { matcher: parts.matcher ?? matcher, ...hookCommand(parts.file ?? fileName, parts.args ?? args) };
    }).filter((s) => s.matcher);

    ctx.changed = wireHooks(ctx.data, specs, retiredHooks);

    const deny = denyPass(ctx, retiredDeny);
    if (rekeyOverrides(ctx.data, renamed, ctx.log, ctx.label, onDisk)) ctx.changed = true;
    nameSkillRows(ctx.data, renamed, ctx.log, ctx.label, onDisk);

    if (approvals(ctx, ctx.data, ctx.label)) ctx.changed = true;

    const seeded = seedsBefore(ctx);
    seedAttribution(ctx, attribution);
    seedWorktreeBase(ctx, worktreeBase);
    seedListingBudget(ctx, skillBudget);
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
        seeds: childSeeds || noModeSeed || heldUnread ? (key) => (!childSeeds || childSeeds(key)) && !(noModeSeed && MODE_KEYS.includes(key)) && !(heldUnread && ctx.MOVED.has(key)) : null, seedLabel: variablesFile ? (key) => (ctx.MOVED.has(key) || Object.hasOwn(fileValues, key) ? path.basename(variablesFile) : ctx.label) : null,
        chain: ctx.childEnv && ctx.childEnv.linked ? { values: ctx.memberEnv, ignored: ctx.childEnv.ignored || [] } : null }) && !ctx.vars) ctx.changed = true;
    // The seats route (`--seats-route`): written into this file's env, never removed, and ledgered by `writtenNow` below.
    if (routeKey && isPlainObject(ctx.data.env) && ctx.data.env[ROUTE_KEY] !== routeKey)
    {
        ctx.log(`  ${ctx.label} env: ${ROUTE_KEY} ${ctx.data.env[ROUTE_KEY] === undefined ? 'absent' : `'${ctx.data.env[ROUTE_KEY]}'`} -> '${routeKey}' (--seats-route)`);
        ctx.data.env[ROUTE_KEY] = routeKey;
        ctx.changed = true;
    }
    // D5: a decision for a key settings.local.json holds lands there, where it takes effect over variables.json - said so.
    if (ctx.vars && ctx.overlay)
    {
        const decided: [string, Decision | null | undefined][] = [['ALFRED_CODE_AUTO_COMPACT', autoCompact], ['ALFRED_CODE_MEMORY', ctx.memory], ['ALFRED_CODE_AGENTS', ctx.agents], ['ALFRED_CODE_DOCS_VERSIONING', ctx.docsVersioning]];
        for (const [key, flag] of decided)
            if (flag && flag.value && Object.hasOwn(ctx.overlay, key) && !(agentsTeam && key === AGENTS_KEY)) overridden(ctx, key, variablesFile);
    }
    if (compactWindows) dropSeededWindows(ctx);
    const memoryOurs = memoryPass(ctx);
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
    // R098: the keys this file held before the run, under the names the env pass renamed them to: what a failed variables.json
    // write keeps in this file - the stack's rows it held, and the rows the move carried out of settings.json, which are in no
    // other file now (final review finding 1).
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
        if (settingsEnvBefore === null && isPlainObject(ctx.data.env) && !Object.keys(ctx.data.env).length) delete ctx.data.env;
        if ((ctx.data.env === undefined ? null : JSON.stringify(ctx.data.env)) !== settingsEnvBefore) ctx.changed = true;
    }
    const managedDeny = ledgerDeny(ctx, deny, denyBefore);
    const managedHooks = ledgerHooks(ctx, wiredBefore);
    const managedSettings = managedSeeds(ctx, seeded);
    // Claude's own memory switch, when the custom-memory pass above wrote it or holds the stack's row for it.
    if (memoryOurs) managedSettings.autoMemoryEnabled = valueHash(JSON.stringify(ctx.data.autoMemoryEnabled));
    const managed = { file: ctx.label, env: managedEnv, deny: managedDeny, hooks: managedHooks,
        settings: Object.keys(managedSettings).length ? { [ctx.label]: managedSettings } : {} };

    carryInheritedOverrides(ctx, inheritedOverrides);
    if (sharedFile && sharedFile !== file && fs.existsSync(sharedFile)) leaveSharedFile(ctx, { sharedFile, inheritedOverrides, retiredHooks, docsPath, keepOwn });

    if (putModesBack(ctx.data, managedEnv[ctx.label])) ctx.changed = true;
    // What left a settings file for variables.json: this file's own variables (at local scope) and the rows the move carried - each key
    // this file held before the run and no longer holds, a renamed one under its new name.
    const fromSettings = new Set([...[...settingsHad].filter((k) => !removedMine(k) && (!own || !Object.hasOwn(own, k))), ...Object.keys(take).filter((k) => movable(ctx, k))]);
    // A key a migration retired on the way (3.11.0: ALFRED_CODE_AUTO_COMPACT=0) left the file but never reached variables.json.
    const variablesMoved = moved.length ? [...fromSettings].filter((k) => !(isPlainObject(ctx.data.env) && Object.hasOwn(ctx.data.env, k)) && moved.includes(renamedTo(ctx, k))) : [];
    if (!ctx.changed) return { written: false, refused: false, managed, variablesMoved };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    putFile(file, stringifyLike(ctx.data, formatOf(fileText)));
    return { written: true, refused: false, managed, variablesMoved };
}
