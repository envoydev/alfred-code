// The installer command's ledger: what a run leaves the stamp to record, what of it a release dropped, and the stamp's own readers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as mcp from './mcp.mts';
import * as settings from './settings.mts';
import { homeOf } from '../derive-state-command.mts';
import { placement } from '../plugin-placement.mts';
import * as seeds from './seeds.mts';
import * as pinsLayer from './pins.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { carriedRows } from './records.mts';
import { removePath } from './remove-path.mts';
import * as links from './links.mts';
import * as variables from './variables.mts';
import { isStackText } from './agent-folders/plan.mts';
import { readJson } from './json-file.mts';
import * as layout from '../../stack/hooks/layout.mts';
import type { Ctx, Ledger, ManagedRows, SettingsDoc, McpEntryArg, Kind, Lists, PickLists, Resolved, Rt } from './alfred-code-types.mts';
import { HOOK_ENGINES, HOOK_MODULES, NAV_CONTEXT } from './alfred-code-lists.mts';
import { gitTracks } from './alfred-code-copy.mts';
import { registrationsAt, stackShape } from './alfred-code-mcps.mts';
import { readTextOrNull } from '../core/disk-reads.mts';
// Kept for alfred-code-secrets.mts, which imports it from here.
export { releaseVersion } from './release-version.mts';

// What this run leaves the stamp to record as MANAGED here (its `managed-*` lines). The settings half
// comes from the writer; a file it did not write this run keeps the keys the last run recorded that
// still hold the value it wrote. The .mcp.json half and the copies are read off disk at the end, so they
// are what the run actually left.
export function ledgerOf(ctx: Ctx)
{
    const prior: Partial<Ledger> = ctx.ledger || {};
    // A settings file this run could not read was not written either, so what the last run recorded there still stands: read
    // as {} it would drop every entry, and nothing restores them once the file is fixed.
    const unreadable = (name: string) => { try { settings.readSettings(path.join(ctx.claudeDir, name)); return false; } catch { return true; } };
    // A variables-file row the writer did not carry this run (no move: an ignored data root) is checked against the file.
    const envNow = (name: string) =>
    {
        if (name === layout.VARIABLES_LEDGER) return variables.read(variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root })).values;
        const env = (readJson(path.join(ctx.claudeDir, name)) || {}).env;
        return env && typeof env === 'object' ? env : {};
    };
    // The same holds for a variables.json that is not valid JSON or cannot be read.
    const heldUnusable = (): boolean => { const held = variables.read(variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root })); return held.malformed !== null || held.unreadable; };
    const still = (name: string, keys: Record<string, string> | null | undefined) => ((name === layout.VARIABLES_LEDGER ? heldUnusable() : unreadable(name)) ? { ...keys }
        : Object.fromEntries(Object.entries(keys || {}).filter(([k, h]) => Object.hasOwn(envNow(name), k) && stampLayer.valueHash(envNow(name)[k]) === h)));
    const part: Omit<ManagedRows, 'file'> & { file?: string | undefined } = ctx.managedSettings || { env: {}, deny: prior.deny || [], hooks: prior.hooks || [], settings: {} };
    // A deny row or hook wiring the last run recorded in a file this run did not write (settings.json, whose rows the
    // move takes) is carried while that file still holds it or cannot be read - the run after the fix moves it.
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
    // Docs memory's row (memory-dir.mts) is decided there on every path, so it is set or dropped here, not carried.
    // Always last in its file: the carry puts a prior row before the workspace rows, so a kept place moved on a re-run.
    if (ctx.memoryDirRow !== undefined)
    {
        const rows = { ...(settingsKeys['settings.local.json'] || {}) };
        delete rows.autoMemoryDirectory;
        if (ctx.memoryDirRow) rows.autoMemoryDirectory = ctx.memoryDirRow;
        if (Object.keys(rows).length) settingsKeys['settings.local.json'] = rows;
        else delete settingsKeys['settings.local.json'];
    }
    // No run registers a server: the .mcp.json and account rows are what an earlier run recorded and is still there unchanged,
    // so a later run, or uninstall, still knows them for the stack's.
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
        // A .mcp.json that cannot be read holds no evidence, so its ledger rows stand as the last run recorded them.
        mcp: registrationsAt(ctx, 'project').state === 'unreadable' && prior.mcp ? { ...prior.mcp } : mcp.managedMcp({ servers, prior: prior.mcp || null, written: [], adopt: (name, entry) => stackShaped(ctx, name, entry) }),
        mcpAt,
        files: managedFiles(ctx),
        settings: settingsKeys,
        // The workspace CLI records the account key and the wraps between runs, and the stamp is rebuilt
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
        && readTextOrNull(agentsMd) === seeds.agentsMdBody({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir })) put('AGENTS.md', agentsMd);
    // A recorded file this run cannot read holds no evidence either way, so its row stands as the last run recorded it -
    // the settings rule (an unreadable file keeps its rows); hashing it threw and failed the whole run at its last step.
    for (const [rel, h] of Object.entries((ctx.ledger && ctx.ledger.files) || {}))
    {
        // The canary's row is its own step's alone (ctx.canary, set on every run that writes the ledger), kept at its old place
        // so a run that changes nothing writes the same stamp. Carried from the record it was read through a link the user put
        // there, written back, and the uninstall then removed their link.
        if (rel === 'rules/alfred-rules.md') { if (ctx.canary) out[rel] = ctx.canary; continue; }
        if (out[rel] || (rel.startsWith('skills/') && ctx.foreignSkills.has(rel.slice('skills/'.length)))) continue;
        let now;
        try { now = library.hashItem(ledgerPath(ctx, rel)); }
        catch { out[rel] = h; continue; }
        if (now === h || (ctx.respelledSeeds && ctx.respelledSeeds.has(rel))) out[rel] = now;
    }
    if (ctx.canary) out['rules/alfred-rules.md'] = ctx.canary;
    if (isStackText(readTextOrNull(path.join(ctx.claudeDir, '.gitignore')))) put('.gitignore', path.join(ctx.claudeDir, '.gitignore'));
    return out;
}

// The AGENTS.md row is read where the seed sits, under the install's name - .claude/, or the root on --instructions-at root
// (seeds.seededAgentsMdPath).
export const ledgerPath = (ctx: Ctx, rel: string): string => (rel === 'AGENTS.md' ? ctx.seedFile || seeds.seededAgentsMdPath(ctx.projectRoot, ctx.instructionsKind)
    : rel.startsWith('skills/') ? path.join(ctx.skillsDir, rel.slice(7)) : rel.startsWith('agents/') ? links.agentAt(ctx.agentsDir, rel.slice(7)) : path.join(ctx.claudeDir, ...rel.split('/')));

// A copy the last run recorded that this RELEASE no longer ships at all goes - when it still holds
// what the stack wrote; an edited one is the user's and stays, said. The `retired` lists prune under the
// same record test (`retiredKeep`).
export function pruneDroppedCopies(ctx: Ctx): void
{
    const files = (ctx.ledger && ctx.ledger.files) || {};
    if (!Object.keys(files).length) return;
    const shipped = new Set([
        ...[...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0]))].concat(HOOK_ENGINES, HOOK_MODULES).map((f) => `hooks/${f}`),
        ...ctx.manifest.catalogs.skills.map((e) => `skills/${e.split('|').pop()}`),
        ...ctx.manifest.agents.map((a) => `agents/${a}`), 'AGENTS.md', '.gitignore', 'rules/alfred-rules.md',   // the canary's own step removes it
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
            // launches with the file: read fresh, since the step's own reads predate its removals.
            const user = navContextUser(ctx);
            if (now !== h) ctx.log(`  ${rel}: kept - the stack copied it for a navigation registration no release writes now, but it was changed since, so it is yours`);
            else if (user) ctx.log(`  ${rel}: kept - ${user} still launches with it; it goes on the first update after that registration does`);
            else { removePath(at); ctx.report.remove('file', rel); ctx.log(`  ${rel} removed - no navigation registration names it now`); }
            continue;
        }
        const [fileKind, ...fileRest] = rel.split('/');
        const [kindName, itemName] = fileRest.length ? [(fileKind ?? '').replace(/s$/, ''), fileRest.join('/')] : ['file', rel];
        if (now !== h) { ctx.report.keep(kindName, itemName); ctx.log(`  ${rel}: kept - the stack copied it and this release no longer ships it, but it was changed since, so it is yours`); continue; }
        if (/^(skills|agents)\//.test(rel) && gitTracks(ctx, at)) { ctx.report.keep(kindName, itemName); ctx.log(`  ${rel}: kept - the stack copied it and this release no longer ships it, but git tracks it here, so it is yours`); continue; }
        removePath(at);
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

export function summarise(ctx: Ctx, failures: number): void
{
    const hookFiles = new Set(ctx.lists.hooks.map((e) => e.split('::')[0]));
    let line = `  installed/refreshed this run - skills=${ctx.lists.skills.length}, plugins=${ctx.lists.plugins.length}`
        + `, hooks=${hookFiles.size}, agents=${ctx.lists.agents.length}, rules=${ctx.lists.rules.length}`;
    line += ctx.args.keepPins ? '; keep-pins=on' : '; keep-pins=off (agent model/effort pins reset to catalog defaults)';
    ctx.log(line);
    // A teammate's older core reads the settings env alone.
    if (ctx.variablesMoved && ctx.args.scope !== 'local')
        ctx.log(`  variables: ${ctx.variablesMoved} keys moved to ${ctx.dataInfo.root}/${layout.variablesName(path.resolve(ctx.projectRoot, ctx.dataInfo.root))} - a teammate on 2.12.0 or older reads none of them until they update; a downgrade needs them put back in .claude/settings.json by hand`);
    if (failures) ctx.log(`  ${failures} step(s) reported a failure above - the rest of the run completed`);
}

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

/** The hooks the stamp records as shipped, or none where it cannot be read. */
export function readStampHooks(file: string | null | undefined)
{
    if (!file) return [];
    try { return ((/^shipped-hooks: (.*)$/m.exec(fs.readFileSync(file, 'utf8')) || [])[1] ?? '').split(',').filter(Boolean); }
    catch { return []; }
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
        // An empty copy list prunes every library copy, so a call that failed is never read as one.
        if (!copyList.ok) throw new Error(`copy list not computed (${copyList.stderr.split('\n')[0]})`);
        return { entries: ctx.rt.lines(entries.stdout), copy: ctx.rt.lines(copyList.stdout) };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
