// The installer command's ledger and uninstall steps, and the small readers beside them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENUMS } from './args.mts';
import { compareVersions } from './source.mts';
import { loadManifest } from './manifest.mts';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import { homeOf } from '../derive-state-command.mts';
import { placement } from '../plugin-placement.mts';
import * as seeds from './seeds.mts';
import * as pinsLayer from './pins.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { carriedRows } from './records.mts';
import * as nativeRules from './native-rules.mts';
import * as runtime from './runtime.mts';
import { removeCursorRules } from './cursor-rules/effects.mts';
import * as uninstallLayer from './uninstall-command.mts';
import * as toolIgnoresLayer from './tool-ignores.mts';
import * as workspace from './workspace.mts';
import * as links from './links.mts';
import * as variables from './variables.mts';
import * as modes from './modes.mts';
import { isStackText } from './agent-folders/plan.mts';
import { readJson } from './json-file.mts';
import { marketOf } from './brand.mts';
import * as layout from '../../stack/hooks/layout.mts';
import type { Ctx, Ledger, ManagedRows, SettingsDoc, McpEntryArg, UninstallOptions, Kind, Log, Lists, PickLists, Resolved, Rt } from './alfred-code-types.mts';
import { HOOK_ENGINES, HOOK_MODULES, NAV_CONTEXT, CORE_DEP_PLUGINS, SHIPPED_DENY } from './alfred-code-lists.mts';
import { readOrNull, gitTracks } from './alfred-code-copy.mts';
import { registrationsAt, stackShape, listingRead, liftMemorySwitchOff } from './alfred-code-mcps.mts';

// --- R10 THE LEDGER ------------------------------------------------------------------------------
// What this run leaves the stamp to record as MANAGED here (stamp.js `managed-*`). The settings half
// comes from the writer; a file it did not write this run keeps the keys the last run recorded that
// still hold the value it wrote. The .mcp.json half and the copies are read off disk at the end, so they
// are what the run actually left.
export function ledgerOf(ctx: Ctx)
{
    const prior: Partial<Ledger> = ctx.ledger || {};
    // Review finding 5: a settings file this run could not read was not written either, so what the last
    // run recorded there still stands - read as {} it would drop every entry, and nothing restores them
    // once the file is fixed.
    const unreadable = (name: string) => { try { settings.readSettings(path.join(ctx.claudeDir, name)); return false; } catch { return true; } };
    // A variables-file row the writer did not carry this run (no move: an ignored data root) is checked against the file.
    const envNow = (name: string) =>
    {
        if (name === layout.VARIABLES_LEDGER) return variables.read(variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root })).values;
        const env = (readJson(path.join(ctx.claudeDir, name)) || {}).env;
        return env && typeof env === 'object' ? env : {};
    };
    // A variables.json that is not valid JSON, or that cannot be read, reads as no values and is never written over, so what the last run recorded there still stands, as for
    // a settings file that cannot be read: read as {} it would drop every row, and nothing restores them once the file is fixed.
    const heldUnusable = (): boolean => { const held = variables.read(variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root })); return held.malformed !== null || held.unreadable; };
    const still = (name: string, keys: Record<string, string> | null | undefined) => ((name === layout.VARIABLES_LEDGER ? heldUnusable() : unreadable(name)) ? { ...keys }
        : Object.fromEntries(Object.entries(keys || {}).filter(([k, h]) => Object.hasOwn(envNow(name), k) && stampLayer.valueHash(envNow(name)[k]) === h)));
    const part: Omit<ManagedRows, 'file'> & { file?: string | undefined } = ctx.managedSettings || { env: {}, deny: prior.deny || [], hooks: prior.hooks || [], settings: {} };
    // A deny row or hook wiring the last run recorded in a file this run did not write (settings.json, whose rows the
    // move takes) is carried while that file still holds it or cannot be read - Ruling 9: the run after the fix moves it.
    const other = <Row extends { file: string }>(rows: Row[] | null | undefined, holds: (doc: SettingsDoc, row: Row) => boolean) => (ctx.managedSettings ? (rows || []).filter((r) => r.file !== part.file
        && (unreadable(r.file) || holds(readJson(path.join(ctx.claudeDir, r.file)) || {}, r))) : []);
    const deny = [...part.deny, ...other(prior.deny, (d: SettingsDoc, r) => ((d.permissions || {}).deny || []).includes(r.entry))];
    const hooks = [...part.hooks, ...other(prior.hooks, (d: SettingsDoc, r) => settings.wiringsOf(d.hooks).some((w) => w.id === r.id))];
    const env = { ...part.env };
    for (const [name, keys] of Object.entries(prior.env || {})) if (!env[name]) env[name] = still(name, keys);
    // A workspace array member (claudeMdExcludes[<hash>]) and a key of an object (skillOverrides{<hash>}) are carried apart from the keyed rows, below.
    const keyed = (keys: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(keys || {}).filter(([at]) => !settings.MEMBER_PATH.test(at) && !settings.KEY_PATH.test(at)));
    const settingsKeys = Object.fromEntries(Object.entries(part.settings || {}).map(([name, keys]) => [name, keyed(keys)]));
    // A row's path is read as the writer wrote it: one key (autoMemoryEnabled), two (attribution.commit) or three
    // (modelSettings.<id>.autoCompactWindow).
    for (const [name, keys] of Object.entries(prior.settings || {}))
        if (!settingsKeys[name]) settingsKeys[name] = unreadable(name) ? keyed(keys) : Object.fromEntries(Object.entries(keyed(keys)).filter(([at, h]) =>
        {
            const spot = settings.settingAt(readJson(path.join(ctx.claudeDir, name)), at);
            return spot ? Object.hasOwn(spot.holder, spot.key) && stampLayer.valueHash(JSON.stringify(spot.holder[spot.key])) === h : false;
        }));
    for (const [name, rows] of Object.entries(settings.carryMemberRows({ claudeDir: ctx.claudeDir, priorSettings: prior.settings, workspaceRows: ctx.workspaceRows })))
        settingsKeys[name] = { ...(settingsKeys[name] || {}), ...rows };
    // Docs memory's row (memory-dir.mts step) is decided there on every path, so it is set or dropped here, not carried.
    // Always last in its file: the carry puts a prior row before the workspace rows, so a kept place moved on a re-run.
    if (ctx.memoryDirRow !== undefined)
    {
        const rows = { ...(settingsKeys['settings.local.json'] || {}) };
        delete rows.autoMemoryDirectory;
        if (ctx.memoryDirRow) rows.autoMemoryDirectory = ctx.memoryDirRow;
        if (Object.keys(rows).length) settingsKeys['settings.local.json'] = rows;
        else delete settingsKeys['settings.local.json'];
    }
    // No run registers a server since 2.10.1: the .mcp.json and account rows are what an earlier run recorded and is still
    // there unchanged (retireMcps removes them on the first update past each retirement) - so a later run, or uninstall,
    // still knows them for the stack's.
    const servers = mcp.registrationsAt({ scope: 'project', mcpFile: ctx.mcpFile, projectRoot: ctx.projectRoot }).servers;
    const mcpAt: Record<string, ReturnType<typeof mcp.managedMcp>> = {};
    for (const scope of ['local', 'user'])
    {
        const regs = mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
        const was = (prior.mcpAt || {})[scope] || {};
        const now = regs.state === 'unreadable' ? { ...was } : mcp.managedMcp({ servers: regs.servers, prior: was, written: [] });
        if (Object.keys(now).length) mcpAt[scope] = now;
    }
    return {
        env, deny, hooks,
        // Delta F-UNREAD: a .mcp.json that cannot be read holds no evidence, so its ledger rows stand as the last run recorded them.
        mcp: registrationsAt(ctx, 'project').state === 'unreadable' && prior.mcp ? { ...prior.mcp } : mcp.managedMcp({ servers, prior: prior.mcp || null, written: [], adopt: (name, entry) => stackShaped(ctx, name, entry) }),
        mcpAt,
        files: managedFiles(ctx),
        settings: settingsKeys,
        // Workspace layering: the CLI records the D5 key (and release 2 the wraps) between runs, and the stamp is rebuilt
        // from these fields, so each is carried as recorded; the copied servers are what the workspace step left.
        ...(prior.account ? { account: prior.account } : {}),
        ...(ctx.workspaceMcp !== undefined ? (ctx.workspaceMcp ? { workspaceMcp: ctx.workspaceMcp } : {}) : prior.workspaceMcp ? { workspaceMcp: prior.workspaceMcp } : {}),
        ...(prior.workspaceWrap ? { workspaceWrap: prior.workspaceWrap } : {}),
    };
}

// The fallback's evidence for a .mcp.json entry with no ledger to read: a name the stack registered (every one is retired
// now, an add-back name never) in the stack's own shape (stackShape).
function stackShaped(ctx: Ctx, name: string, entry: unknown): boolean
{
    const names = new Set([...mcp.PW_SERVERS, ...ctx.manifest.retired.mcps, ...ctx.legacyMcps]);
    return names.has(name) && !mcp.ADD_BACK_NAMES.has(name) && stackShape(ctx, name, entry as McpEntryArg);
}

// Every copy outside the library this run made - the engines, and on the copy routes the hooks, their
// modules, the skills and the seats - hashed as they stand now, plus a copy the last run recorded that
// is still here unchanged (a hook, skill or seat this run did not select stays on disk, and stays ours).
function managedFiles(ctx: Ctx)
{
    const out: Record<string, string | null> = {};
    const put = (rel: string, at: string) => { const h = library.hashItem(at); if (h) out[rel] = h; };
    const hooks = ctx.routes.hooks ? HOOK_ENGINES : [...new Set(ctx.lists.hooks.map((e) => e.split('::')[0] ?? ''))].concat(HOOK_ENGINES, HOOK_MODULES);
    for (const f of hooks) put(`hooks/${f}`, path.join(ctx.claudeDir, 'hooks', f));
    if (!ctx.routes.skills)
    {
        for (const n of ctx.lists.skills.map((e) => e.split('|').pop() ?? '')) if (!ctx.foreignSkills.has(n)) put(`skills/${n}`, path.join(ctx.skillsDir, n));
        for (const a of ctx.lists.agents) if (!ctx.foreignSeats.has(a.replace(/\.md$/, ''))) put(`agents/${a}`, links.agentDir(ctx.agentsDir, a));
        for (const n of ctx.held ? ctx.held.skills : []) if (!ctx.foreignSkills.has(n)) put(`skills/${n}`, path.join(ctx.skillsDir, n));
        for (const n of ctx.held ? ctx.held.agents : []) if (!ctx.foreignSeats.has(n)) put(`agents/${n}.md`, links.agentDir(ctx.agentsDir, n));
    }
    // The carry invariant, copy route: a recorded skill or seat the project edited and this run did not rewrite keeps its record.
    if (!ctx.routes.skills) Object.assign(out, carriedRows(ctx.records, { skill: ctx.skillsDir, agent: ctx.agentsDir }, ctx.rewrittenRows || new Set(Object.keys(out))));
    // An AGENTS.md this run seeded (or moved from its 2.1.6 CLAUDE.md name) is the template's until init fills it in - from then on it is the project's.
    if (ctx.stackAgentsMd) put('AGENTS.md', ledgerPath(ctx, 'AGENTS.md'));
    // No ledger to read (an older stamp): an AGENTS.md still byte for byte the seed is the stack's.
    const agentsMd = path.join(ctx.claudeDir, 'AGENTS.md');
    if (!(ctx.ledger && ctx.ledger.files) && !out['AGENTS.md'] && fs.existsSync(agentsMd)
        && readOrNull(agentsMd) === seeds.agentsMdBody({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir })) put('AGENTS.md', agentsMd);
    // A recorded file this run cannot read holds no evidence either way, so its row stands as the last run recorded it -
    // the settings rule (an unreadable file keeps its rows); hashing it threw and failed the whole run at its last step.
    for (const [rel, h] of Object.entries((ctx.ledger && ctx.ledger.files) || {}))
    {
        if (out[rel] || (rel.startsWith('skills/') && ctx.foreignSkills.has(rel.slice('skills/'.length)))) continue;
        let now;
        try { now = library.hashItem(ledgerPath(ctx, rel)); }
        catch { out[rel] = h; continue; }
        if (now === h || (ctx.respelledSeeds && ctx.respelledSeeds.has(rel))) out[rel] = now;
    }
    if (ctx.canary) out['rules/alfred-rules.md'] = ctx.canary;
    if (isStackText(readOrNull(path.join(ctx.claudeDir, '.gitignore')))) put('.gitignore', path.join(ctx.claudeDir, '.gitignore'));
    return out;
}

// The AGENTS.md row is read where the seed sits, under the install's name - .claude/, or the root on --instructions-at root
// (seeds.seededAgentsMdPath).
export const ledgerPath = (ctx: Ctx, rel: string): string => (rel === 'AGENTS.md' ? ctx.seedFile || seeds.seededAgentsMdPath(ctx.projectRoot, ctx.instructionsKind)
    : rel.startsWith('skills/') ? path.join(ctx.skillsDir, rel.slice(7)) : rel.startsWith('agents/') ? links.agentAt(ctx.agentsDir, rel.slice(7)) : path.join(ctx.claudeDir, ...rel.split('/')));

// R10: a copy the last run recorded that this RELEASE no longer ships at all goes - when it still holds
// what the stack wrote; an edited one is the user's and stays, said. The `retired` lists prune under the
// same record test (`retiredKeep`).
export function pruneDroppedCopies(ctx: Ctx): void
{
    const files = (ctx.ledger && ctx.ledger.files) || {};
    if (!Object.keys(files).length) return;
    const shipped = new Set([
        ...[...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0]))].concat(HOOK_ENGINES, HOOK_MODULES).map((f) => `hooks/${f}`),
        ...ctx.manifest.catalogs.skills.map((e) => `skills/${e.split('|').pop()}`),
        ...ctx.manifest.agents.map((a) => `agents/${a}`), 'AGENTS.md', '.gitignore', 'rules/alfred-rules.md',   // the canary's own step removes it (4c)
    ]);
    for (const [rel, h] of Object.entries(files))
    {
        if (shipped.has(rel)) continue;
        // The 2.1.6 seed's name: the move step already said where it went, or why it stayed - it is never pruned.
        if (rel === 'CLAUDE.md') continue;
        const at = ledgerPath(ctx, rel);
        const now = library.hashItem(at);
        if (!now) continue;
        if (rel === NAV_CONTEXT)
        {
            // The stack ships no navigation server since 2.10.1, but a registration the retire step kept as the user's still
            // launches with the file (final review A3): read fresh, since the step's own reads predate its removals.
            const user = navContextUser(ctx);
            if (now !== h) ctx.log(`  ${rel}: kept - the stack copied it for a navigation registration no release writes now, but it was changed since, so it is yours`);
            else if (user) ctx.log(`  ${rel}: kept - ${user} still launches with it; it goes on the first update after that registration does`);
            else { fs.rmSync(at, { force: true }); ctx.report.remove('file', rel); ctx.log(`  ${rel} removed - no navigation registration names it now`); }
            continue;
        }
        const [fileKind, ...fileRest] = rel.split('/');
        const [kindName, itemName] = fileRest.length ? [(fileKind ?? '').replace(/s$/, ''), fileRest.join('/')] : ['file', rel];
        if (now !== h) { ctx.report.keep(kindName, itemName); ctx.log(`  ${rel}: kept - the stack copied it and this release no longer ships it, but it was changed since, so it is yours`); continue; }
        if (/^(skills|agents)\//.test(rel) && gitTracks(ctx, at)) { ctx.report.keep(kindName, itemName); ctx.log(`  ${rel}: kept - the stack copied it and this release no longer ships it, but git tracks it here, so it is yours`); continue; }
        fs.rmSync(at, { recursive: true, force: true });
        ctx.report.remove(kindName, itemName);
        ctx.log(`  ${rel} removed - the stack copied it and this release no longer ships it`);
    }
}

// The registration that still names the navigation context file, as '<scope>-scope registration <name>' - or one at a scope
// that cannot be read, which may - else null.
function navContextUser(ctx: Ctx)
{
    for (const scope of ['project', 'local', 'user'])
    {
        const regs = mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
        if (regs.state === 'unreadable') return `a ${scope}-scope registration in ${regs.file}, which could not be read,`;
        const name = Object.keys(regs.servers).find((n) => JSON.stringify(regs.servers[n]).includes(NAV_CONTEXT));
        if (name) return `the ${scope}-scope registration ${name}`;
    }
    return null;
}

// THE UNINSTALL ORDER (uninstall.js holds the decisions): plugin rows, then .mcp.json and the local- and
// user-scope registrations, then the settings entries, then the copies, then the stamp - last, and only
// when nothing failed.
export function runUninstall({ stamp, dataInfo, projectRoot, claudeDir, configDir, accountFile, accountUnread, backupDirs, env, hasClaude, claudeBroken, cli, readRaw, readMarkets, instructionsSeed = '', log, note, err, failures }: UninstallOptions): number
{
    const { file, ledger } = stamp;
    const raw = stampLayer.readStampScope(file).toLowerCase();
    const scope = raw === 'global' ? 'user' : ENUMS.scope.values.includes(raw) ? raw : 'project';
    log(`action: uninstall [scope=${scope}, account=${configDir}]`);
    // Review finding 3: a listing that did not answer is no empty list - acted on, it removes no plugin
    // row and then deletes the stamp that lists them. Refused before any change, so a retry finishes.
    const before = new Set(mcp.accountBackups(backupDirs).map((b) => b.file));
    const rawList = hasClaude ? readRaw() : '';
    // Review 2.1.6 m3: the stack's local- and user-scope registrations live in the account file, and a claude call that
    // met it corrupt - this listing read, or a command's source step before the installer - moved them into the CLI's
    // backup. Removing nothing and deleting the stamp would leave them with no record once a copy is put back, so the run
    // refuses before any change, naming the backup: the account file unreadable at its start, or replaced since the stamp
    // - and in both, only while it holds none of the registrations the ledger records (re-verify N1: a copy put back, as
    // the CLI's own notice advises, ends the refusal).
    const made = accountUnread ? mcp.accountBackups(backupDirs).filter((b) => !before.has(b.file)).pop() : null;
    const noneHeld = (at: string, rows: Record<string, unknown>) => { const held = mcp.registrationsAt({ scope: at, mcpFile: path.join(projectRoot, '.mcp.json'), accountFile, projectRoot }).servers; return !Object.keys(rows).some((n) => Object.hasOwn(held, n)); };
    const stamped = stampLayer.readInstalledAt(file);
    const lostAt = Object.entries(ledger.mcpAt || {}).filter(([at, rows]) => Object.keys(rows).length && noneHeld(at, rows))
        .map(([at, rows]) => [at, mcp.accountLoss({ backups: mcp.accountBackups(backupDirs), stamped, recorded: rows, held: {}, entry: false })] as const)
        .filter(([, loss]) => loss.backup);
    const backup = made ? made.file : lostAt[0]?.[1].backup ?? '';
    const lostLine = () =>
    {
        const at = Number((/\.(\d+)$/.exec(backup) || [])[1]);
        const good = mcp.accountBackups(backupDirs, 'good').filter((b) => b.ms < at).pop();
        err(`error: ${accountFile} ${made ? 'could not be read' : 'was replaced since the last run'} - the claude CLI kept the old one as ${backup}, and the stack's local- and user-scope registrations are in it; nothing was removed - put a whole copy back over ${accountFile} (that one fixed${good ? `, or the CLI's last good copy ${good.file}` : ''}), or run /alfred-code:update, which drops the record of the registrations it no longer holds, then run uninstall again\n`);
    };
    if (hasClaude && !listingRead(rawList))
    {
        err('error: `claude plugin list --json` did not answer with a plugin listing, so the stack\'s plugin rows cannot be told apart - nothing was removed; fix what that command prints, then run uninstall again\n');
        if (backup) lostLine();
        return 1;
    }
    if (backup) { lostLine(); return 1; }
    // workspace.json: a record the release below would write that reads garbage holds uninstall back before any change -
    // run past it, a garbage child would be filed as stale and a garbage parent fail after the files were removed.
    const garbled = workspace.garbageOnLeave({ projectRoot, env, dataRoot: dataInfo.root });
    if (garbled.length)
    {
        for (const rel of garbled) err(`error: ${rel} is not valid JSON - the workspace links it records cannot be released; nothing was removed - fix it by hand, then run uninstall again\n`);
        return 1;
    }
    // A settings file that cannot be read may hold anything of the stack's, so it holds uninstall back before any change.
    const closed = ['settings.json', 'settings.local.json'].filter((name) => unreadableFile(path.join(claudeDir, name)));
    if (closed.length)
    {
        for (const name of closed) err(`error: .claude/${name} cannot be read - nothing was removed and the stamp stays; make it readable and writable, then run uninstall again\n`);
        return 1;
    }
    // A settings file the ledger has rows in and no write can reach holds uninstall back before any change too.
    const locked = ['settings.json', 'settings.local.json'].filter((name) => lockedRows(path.join(claudeDir, name), ledger, name));
    if (locked.length)
    {
        for (const name of locked) err(`error: .claude/${name} cannot be written and holds entries the stack wrote - nothing was removed and the stamp stays; make it writable, then run uninstall again\n`);
        return 1;
    }
    if (hasClaude)
    {
        const market = marketOf({ listing: plugins.parsePluginList(rawList, projectRoot, { byMarketplace: true }), marketplaces: readMarkets(), env }).key;
        const manifest = loadManifest(path.join(import.meta.dirname, '..', '..'));
        uninstallLayer.removePlugins({
            rows: plugins.parsePluginList(rawList, projectRoot, { everyScope: true }), market, scope,
            thirdParty: [...manifest.catalogs.plugins, ...CORE_DEP_PLUGINS], foreign: plugins.foreignEntries(path.join(import.meta.dirname, '..', '..')), cli, log, note,
        });
        // Never the bare form: with no --scope the CLI removes the declaration from EVERY scope and uninstalls every
        // plugin installed from it (a session ran it and lost four plugins other projects used - 2026-10-06 report).
        log(`  the marketplace registration is the account's, kept for other projects: claude plugin marketplace remove ${market} --scope user (once no project uses it - without --scope it is removed at every scope and every plugin installed from it goes too)`);
    }
    else if (!claudeBroken) note('the claude CLI is not on PATH - no plugin row was removed; run uninstall again where it is');
    const { removed } = mcp.removeManagedMcp({ mcpFile: path.join(projectRoot, '.mcp.json'), managed: ledger.mcp || {}, log, note });
    uninstallLayer.removeScopedMcp({
        mcpAt: ledger.mcpAt || {}, cli, log, note,
        readAt: (scope) => mcp.registrationsAt({ scope, mcpFile: path.join(projectRoot, '.mcp.json'), accountFile, projectRoot }),
    });
    // The deniedMcpServers entries the stack wrote to switch a broader-scope server off here (the stamp's mcp-denied:
    // line) go with it - a row of the user's own shape stays.
    for (const at of ['local', 'project'])
    {
        const names = stampLayer.readMcpDenied(file).filter((e) => e.scope === at).map((e) => e.name);
        if (names.length) settings.applyMcpDeny({ file: path.join(claudeDir, at === 'local' ? 'settings.local.json' : 'settings.json'), lift: names, log, note });
    }
    // The folder the data is in, read before the settings pass removes the key that named it. Uninstall never moves the
    // user's data, and with the key and the stamp gone no later run would know a folder outside `.alfred`.
    const keptRoot = dataInfo.root;
    for (const r of dataInfo.sources) log(`data root: ${r} is left where it is - a later install uses .alfred`);
    // F26: the docs root the generated rules name - read before removeManagedFiles takes the docs-root rule it reads.
    const docsPath = copy.stampedDocsRoot(projectRoot) || `${keptRoot}/docs`;
    // An earlier release's D2 copies stay as the user's registrations (spec D8): only their record goes.
    const copied = Object.keys((ledger.workspaceMcp || {}).local || {}).sort();
    if (copied.length) log(`  ${workspace.keptCopiesLine(copied)}`);
    fs.rmSync(path.join(projectRoot, ...keptRoot.split('/'), 'state', 'workspace-mcp.json'), { force: true });
    liftMemorySwitchOff({ sourceDir: path.join(import.meta.dirname, '..', '..'), stampFile: file, claudeDir, scope, ledger, log, note });
    // Workspace layering (spec 2.6): a parent's children read as standalone, each keeping the values it read from here
    // (D5) - so before the settings pass below takes this project's seeds out of its `variables.json`.
    workspace.releaseChildren({ projectRoot, env, dataRoot: keptRoot, log: (m) => log(`  ${m}`), note });
    settings.removeManagedSettings({ claudeDir, ledger, shippedDeny: SHIPPED_DENY, mcpRemoved: removed, scope, log, note,
        variablesFile: variables.fileOf(projectRoot, { env: {}, dataRoot: keptRoot }) });
    modes.remove({ projectRoot, log });
    const homeDir = (k: Kind) => links.homeOf(projectRoot, k, { write: false }).dir;
    links.removeLinks({ projectRoot, record: stampLayer.readLinks(file), log });
    uninstallLayer.removeManagedFiles({ claudeDir, skillsDir: homeDir('skills'), agentsDir: homeDir('agents'), library: stampLayer.readLibrary(file) || {}, files: ledger.files || {}, instructionsKind: stampLayer.readInstructionsFile(file), seed: instructionsSeed, log });
    // The stack's `.mdc` copies go before `.cursor`, which the agent-folder removal takes once it is empty.
    const left = removeCursorRules({ projectRoot, record: stampLayer.readCursorRules(file), created: stampLayer.readCreatedDirs(file), scope, rt: runtime, excludes: true, log });
    if (left.failed) note('a Cursor rule file or its folder could not be removed - the stamp stays; run uninstall again to finish');
    uninstallLayer.removeAgentFolders({ projectRoot, claudeDir, created: left.created, log, note });
    nativeRules.removeNative({ projectRoot, log });
    uninstallLayer.removeGeneratedRules({ claudeDir, projectRoot, sourceDir: path.join(import.meta.dirname, '..', '..'), docsPath, log });
    toolIgnoresLayer.removeToolIgnores({ projectRoot, record: stampLayer.readToolIgnores(file), log, note });
    uninstallLayer.removeSessionStatus({ projectRoot, dataRoot: keptRoot, log, note });
    // A child leaves its parent, and D5's account key goes with the last project on the account that records it. This
    // project's own file sits under the root the reader found (`keptRoot`).
    workspace.leaveParent({ projectRoot, env, dataRoot: keptRoot, log: (m) => log(`  ${m}`), note });
    for (const line of workspace.olderProjectLines({ conversions: workspace.takeConversions(), release: releaseVersion(path.join(import.meta.dirname, '..', '..')), compare: compareVersions, env })) log(`  ${line}`);
    const accountHash = ((ledger.account || {})['settings.json'] || {})[workspace.INSTRUCTION_KEY];
    if (accountHash) dropAccountKey({ projectRoot, configDir, accountFile, hash: accountHash, log, note });
    const stillOff = ['settings.json', 'settings.local.json'].filter((n) => (readJson(path.join(claudeDir, n)) || {}).autoMemoryEnabled === false);
    // Docs memory (P3): the folder is the user's lessons, kept whole; with the row gone Claude Code reads its default place.
    const memoryAt = path.resolve(projectRoot, docsPath, 'memory');
    const memoryKept = layout.memoryFiles(memoryAt).length ? `, the docs memory ${path.relative(projectRoot, memoryAt).split(path.sep).join('/')}/ (Claude Code reads its default place again)` : '';
    // R169 (burn-down 2026-11-04): a variables.json still holding the user's own values after the stack's rows went is named.
    const heldVars = variables.fileOf(projectRoot, { env: {}, dataRoot: keptRoot });
    const varsLeft = Object.keys((layout.readVariables(heldVars) || {}).values || {}).length;
    const varsKept = varsLeft ? `, ${keptRoot}/${path.basename(heldVars)} (${varsLeft} of your keys - nothing reads them once the stack is gone)` : '';
    log(`  kept, yours or your data: the instruction file (AGENTS.md or CLAUDE.md) if you filled it in or kept it, and the data root ${keptRoot}/ - the docs${memoryKept}${varsKept}, and whatever an earlier release's servers left there${stillOff.length ? `; autoMemoryEnabled: false stays in ${stillOff.join(' and ')} - yours, so Claude's own memory stays off until you remove it` : ''}`);
    if (failures()) { log(`  stamp kept - ${path.basename(file)} still lists what is left; run uninstall again to finish`); return 0; }
    fs.rmSync(file, { force: true });
    log(`  stamp removed: ${path.basename(file)} - every item the ledger listed is gone, or named above as kept`);
    try { if (!fs.readdirSync(claudeDir).length) fs.rmdirSync(claudeDir); } catch { /* the project's own .claude stays */ }
    return 0;
}

// There, and closed to a read. An absent file is not closed, and one that does not parse reads.
function unreadableFile(file: string): boolean
{
    try { fs.readFileSync(file); return false; }
    catch (err) { return ['EACCES', 'EPERM'].includes((err as NodeJS.ErrnoException).code ?? ''); }
}

// A settings file closed to a write that still holds something a ledger row names: an env key, a deny entry, a hook wiring or
// another setting.
function lockedRows(file: string, ledger: import('./settings-types.mts').LedgerRows, name: string): boolean
{
    if (!fs.existsSync(file)) return false;
    try { fs.accessSync(file, fs.constants.W_OK); return false; }
    catch { /* closed to a write: what it holds decides */ }
    const data = (readJson(file) || {}) as { env?: Record<string, unknown>; permissions?: { deny?: unknown[] } };
    if (Object.keys(ledger.env?.[name] || {}).some((key) => Object.hasOwn(data.env || {}, key))) return true;
    if ((ledger.deny || []).some((row) => row.file === name && data.permissions?.deny?.includes(row.entry))) return true;
    const elsewhere = Object.keys(data).some((key) => key !== 'env' && key !== 'permissions');
    return elsewhere && (Object.keys(ledger.settings?.[name] || {}).length > 0 || (ledger.hooks || []).some((row) => row.file === name));
}

// D5's key at uninstall: removed at its hash only while no other project the account file lists records it. An account
// file that cannot be read tells no other holder apart, so the key stays and the line names the way to take it later.
function dropAccountKey({ projectRoot, configDir, accountFile, hash, log, note }: { projectRoot: string, configDir: string, accountFile: string, hash: string, log: Log, note: Log }): void
{
    const held = workspace.lastHolder({ accountFile, projectRoot });
    if (held.state === 'unreadable')
    {
        log(`  !! workspace: the account's instructionFiles key kept - ${accountFile} could not be read, so the other projects that record it cannot be told; once none does, remove ${workspace.INSTRUCTION_KEY} from ${path.join(configDir, 'settings.json')}, or run workspace.js account-instructions --root ${projectRoot} --remove --hash ${hash} from the Alfred Code snapshot`);
        return;
    }
    if (!held.last)
    {
        const roots = held.others.map((f) => path.dirname(path.dirname(f)));
        log(`  workspace: the account's instructionFiles key kept - ${roots.length} other project${roots.length === 1 ? ' still records' : 's still record'} it: ${roots.join(', ')}`);
        return;
    }
    const r = workspace.removeAccountInstructions({ configDir, hash });
    if (r.removed) log("  workspace: the account's instructionFiles key removed - no other project records it");
    else if (r.why !== undefined && /not valid JSON|could not be written/.test(r.why)) note(`workspace: the account's instructionFiles key was not removed - ${r.why}`);
    else if (r.why !== 'absent') log(`  workspace: the account's instructionFiles key kept - ${r.why}`);
}

export function summarise(ctx: Ctx, failures: number): void
{
    const hookFiles = new Set(ctx.lists.hooks.map((e) => e.split('::')[0]));
    let line = `  installed/refreshed this run - skills=${ctx.lists.skills.length}, plugins=${ctx.lists.plugins.length}`
        + `, hooks=${hookFiles.size}, agents=${ctx.lists.agents.length}, rules=${ctx.lists.rules.length}`;
    line += ctx.args.keepPins ? '; keep-pins=on' : '; keep-pins=off (agent model/effort pins reset to catalog defaults)';
    ctx.log(line);
    // D5's skew line: a teammate's older core reads the settings env alone.
    if (ctx.variablesMoved && ctx.args.scope !== 'local')
        ctx.log(`  variables: ${ctx.variablesMoved} keys moved to ${ctx.dataInfo.root}/${layout.variablesName(path.resolve(ctx.projectRoot, ctx.dataInfo.root))} - a teammate on 2.12.0 or older reads none of them until they update; a downgrade needs them put back in .claude/settings.json by hand`);
    if (failures) ctx.log(`  ${failures} step(s) reported a failure above - the rest of the run completed`);
}

// --- small readers ---------------------------------------------------------

// The stamp's picked lines, `name@home` - the home is what tells a later read-back that an item
// MOVED rather than left with an entry the user removed. An extra has no home and stays plain.
export function stampPickLists(lists: Lists, picks: Set<string> | null, carried: PickLists | null = null): PickLists
{
    const place = placement();
    const pickLine = (kind: Kind, line: string): string[] => lists[kind].map(selection.CATEGORY[kind].name)
        .filter((name: string) => !picks || picks.has(`${line} ${name}`))
        .map((name: string) => { const home = homeOf(place, kind, name); return home ? `${name}@${home}` : name; })
        .concat(carried ? carried[kind] : []);
    return { skills: pickLine('skills', 'skill'), agents: pickLine('agents', 'agent') };
}

export function readStampHooks(file: string | null | undefined)
{
    if (!file) return [];
    try { return ((/^shipped-hooks: (.*)$/m.exec(fs.readFileSync(file, 'utf8')) || [])[1] ?? '').split(',').filter(Boolean); }
    catch { return []; }
}

export function releaseVersion(sourceDir: string): string
{
    try { return JSON.parse(fs.readFileSync(path.join(sourceDir, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; }
    catch { return ''; }
}

export const pinFiles = (ctx: Ctx) => pinsLayer.pinFiles({
    projectRoot: ctx.projectRoot, skillsDir: ctx.skillsDir, agentsDir: ctx.agentsDir,
    agents: ctx.lists.agents, skills: ctx.lists.skills,
});

// The plugin route's closure, from the snapshot's selection-plugins.js over this run's picks; the selection file's temp folder goes on every path.
export function runSelectionPlugins(ctx: Pick<Ctx, 'routes' | 'market' | 'projectRoot' | 'env'> & { source: Pick<Resolved, 'dir'>, lists: Pick<Lists, 'skills' | 'agents'>, rt: Pick<Rt, 'runNode' | 'lines'> })
{
    const script = path.join(ctx.source.dir, 'scripts', 'selection-plugins.js');
    if (!fs.existsSync(script)) throw new Error('selection-plugins.js is not in this source');
    const lines = plugins.selectionLines({
        routes: ctx.routes, skills: ctx.lists.skills, agents: ctx.lists.agents,
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-sel-'));
    try
    {
        const file = path.join(dir, 'selection.txt');
        fs.writeFileSync(file, `${lines.join('\n')}\n`);
        const entries = ctx.rt.runNode(script, ['--selection', file, '--marketplace', ctx.market], { cwd: ctx.projectRoot, env: ctx.env });
        if (!entries.ok) throw new Error(`plugin set not computed (${entries.stderr.split('\n')[0]})`);
        const copyList = ctx.rt.runNode(script, ['--selection', file, '--copy', '--marketplace', ctx.market], { cwd: ctx.projectRoot, env: ctx.env });
        return { entries: ctx.rt.lines(entries.stdout), copy: ctx.rt.lines(copyList.stdout) };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
