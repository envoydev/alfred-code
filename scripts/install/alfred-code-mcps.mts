// The installer command's MCP steps: what a run retires, lifts and says about the servers earlier releases registered.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { compareVersions } from './source.mts';
import * as plugins from './plugins-command.mts';
import * as mcp from './mcp.mts';
import * as settings from './settings.mts';
import { readRetiredPlugins } from '../plugin-placement.mts';
import * as stampLayer from './stamp-command.mts';
import * as variables from './variables.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { readJson, formatOf, stringifyLike } from './json-file.mts';
import { BRAND } from './brand.mts';
import type { Ctx, StoodDownRow, McpEntryArg, LiftOptions } from './alfred-code-types.mts';

// M4 (R132): the one line for a listing the run could not read on the full copy route - the core row that would have been
// switched off, with its command, so its hooks never run beside the copies unsaid.
export function blindStandDown(ctx: Ctx): string
{
    const at = plugins.standDownScope(ctx.cliScope);
    return `the plugin listing could not be read, so the core was not switched off before the copies land - if it is still enabled its hooks run beside them; check /plugin, or: claude plugin disable ${BRAND.core}@${ctx.market} --scope ${at}`;
}

// M9 (R132): the stamp's `stood-down` record after this run. On the full copy route: the earlier record,
// less an entry the settings file there names on again (the user turned it back on), plus what this run
// switched off. On a plugin route: what the switch back still owes - or the whole record when it never
// ran (no claude CLI).
export function stoodDownRecord(ctx: Ctx): StoodDownRow[]
{
    const { prior, now, owed } = ctx.standDown;
    if (plugins.corePluginOn(ctx.routes)) return owed || prior;
    const isOn = engineOn(ctx);
    const kept = prior.filter((e) => isOn(e.spec, e.scope) !== true);
    const key = (e: StoodDownRow) => `${e.scope}:${e.spec}`;
    return [...kept, ...now.filter((e) => !kept.some((k) => key(k) === key(e)))];
}

// The settings file's word on a plugin at one scope - true, false, or undefined when it says nothing.
// It is the file the CLI writes an enable or disable to, and the listing's own flag can be stale (S22).
export const engineOn = ({ configDir, claudeDir }: Pick<Ctx, 'configDir' | 'claudeDir'>) => (spec: string, scope: string | undefined): boolean | undefined =>
{
    const file = scope === 'user' ? path.join(configDir, 'settings.json')
        : path.join(claudeDir, scope === 'local' ? 'settings.local.json' : 'settings.json');
    // A file holding the JSON `null` parses, and readJson hands it back: it names no plugin.
    const on = ((readJson(file) || {}).enabledPlugins || {})[spec];
    return typeof on === 'boolean' ? on : undefined;
};

// `claude plugin list --json` answered with a listing - an array, or `{installed: [...]}` - rather than
// nothing or garbage, which parsePluginList reads as an empty listing either way.
export function listingRead(raw: string): boolean
{
    try { const data = JSON.parse(raw); return Array.isArray(data) || Boolean(data && Array.isArray(data.installed)); }
    catch { return false; }
}

// `claude mcp remove` of a server the scope does not hold exits 1 with this line - nothing to remove
// is nothing to report (measured on 2.1.282: '... in .mcp.json', '... in local scope', '... in user scope').
const MCP_ABSENT = /No MCP server named/;

// The registrations one scope holds, read once per run (mcp.registrationsAt).
export function registrationsAt(ctx: Ctx, scope: string)
{
    ctx.mcpRegs[scope] ||= mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
    return ctx.mcpRegs[scope];
}

// Whether `entry` registered under `name` launches the package a retired stack server ran or calls its url (mcp.identityOf,
// against meta/retired-plugins.json's `registration` rows) - read without a word; registrationOf below names a mismatch.
function stackIdentitiesOf(ctx: Ctx)
{
    ctx.mcpIdentities ||= mcp.stackIdentities({ retiredRows: readRetiredPlugins(ctx.source.dir), renamed: ctx.manifest.renamed.mcps });
    return ctx.mcpIdentities;
}
// Whether `entry` under `name` is the stack's own shape: the release template's exact words for a name the record holds a
// template for (mcp.exactStack, an old name read as its successor's), else - the five 2.0.0 cut, whose registration rows are
// the only shape the stack wrote them in - the package it launches or the url it calls. The package alone is never proof for
// a templated server: the add-back line launches the same one (2026-10-24 - an update took a user's serena out).
export function stackShape(ctx: Ctx, name: string, entry: McpEntryArg): boolean
{
    const current = mcp.currentMcp(name, ctx.manifest.renamed.mcps);
    if (mcp.hasShippedTemplate(current)) return mcp.exactStack(current, entry, { projectRoot: ctx.projectRoot });
    return (stackIdentitiesOf(ctx)[name] || new Set()).has(mcp.identityOf(entry));
}

// A-M2 / A-M3: 'stack' when `name` at `scope` is the stack's own - at local or user scope the ledger's row there at its
// hash, else (no row) the stack's own shape (stackShape) - 'absent' when the scope holds none under the name (no call to
// make), 'foreign' when it is another server the user registered under the same name, or the stack's changed since -
// kept and named once per run - and 'unreadable' when the file cannot be read, which removes nothing, said once.
function registrationOf(ctx: Ctx, name: string, scope: string): string
{
    const regs = registrationsAt(ctx, scope);
    const once = (key: string, line: string) => { if (!ctx.mcpSaid.has(key)) ctx.log(line); ctx.mcpSaid.add(key); };
    if (regs.state === 'unreadable')
    {
        once(`unreadable:${scope}`, `  !! mcp: ${regs.file} could not be read - no ${scope}-scope registration was removed; fix the file and re-run`);
        return 'unreadable';
    }
    const entry = regs.servers[name];
    if (!entry) return 'absent';
    const recorded = scope !== 'project' && ctx.ledger && ctx.ledger.mcpAt ? (ctx.ledger.mcpAt[scope] || {})[name] : undefined;
    if (recorded && recorded !== stampLayer.entryHash(entry))
    {
        once(`${scope}:${name}`, `  mcp ${name}: kept - the ${scope}-scope registration changed since the stack registered it, so it is yours; if it should go: claude mcp remove ${name} -s ${scope}`);
        ctx.mcpForeign.set(name, scope);
        return 'foreign';
    }
    if (recorded || stackShape(ctx, name, entry)) return 'stack';
    once(`${scope}:${name}`, `  mcp ${name}: the ${scope}-scope registration is not the stack's (another server under the same name) - kept; if it should go: claude mcp remove ${name} -s ${scope}`);
    ctx.mcpForeign.set(name, scope);
    return 'foreign';
}

// THE RETIRED SERVERS. The stack ships no MCP server since 2.10.1 and registers none; this step only takes out what an
// earlier release registered - a copy route's .mcp.json row, or its local- or user-scope one - at the run's own scope, on
// the first update past each retirement (mcp.dueRetired), and a name the 2.0.0 rename left behind on every run. Only the
// stack's own: at project scope the row the ledger recorded, unchanged; with no ledger, and at local and user scope, a
// registration launching the retired server's package or calling its url (A-M2). Anything else under the name is the
// user's - kept, named once with its remove command. The plugin rows go with the retired plugins (installPlugins).
export function retireMcps(ctx: Ctx): void
{
    if (!ctx.hasClaude) return;
    const retired = mcp.retiredMcps({ authored: ctx.retiredMcpsDue, legacy: ctx.legacyMcpsDue });
    const rows = readRetiredPlugins(ctx.source.dir);
    const addBack = (name: string) => (rows.find((r) => r.name === name) || rows.find((r) => r.name === mcp.currentMcp(name, ctx.manifest.renamed.mcps)) || {}).addBack;
    const mayRemove = (name: string, scope: string) => registrationOf(ctx, name, scope) === 'stack';
    // R10: a .mcp.json entry goes only when the ledger recorded it and nobody changed it since - one it does not list, or
    // an edited one, is the user's, kept and said once. No ledger (an older stamp) or no entry: the rule above.
    const ledgerMcp = ctx.ledger && ctx.ledger.mcp;
    const mayPrune = (name: string, scope: string) =>
    {
        const ledgerHere = scope === 'project' ? ledgerMcp : null;
        const entry = ledgerHere ? registrationsAt(ctx, 'project').servers[name] : null;
        if (!entry || !ledgerHere) return mayRemove(name, scope);
        if (ledgerHere[name] === stampLayer.entryHash(entry)) return true;
        if (!ctx.mcpSaid.has(`ledger:${name}`))
            ctx.log(`  mcp ${name}: kept - the .mcp.json entry is not the one the stack wrote (${Object.hasOwn(ledgerHere, name) ? 'changed since' : 'the ledger does not list it'}), so it is yours; if it should go: claude mcp remove ${name} -s project`);
        ctx.mcpSaid.add(`ledger:${name}`);
        ctx.mcpForeign.set(name, 'project');
        return false;
    };
    const prune = (name: string, scope: string) =>
    {
        if (!ctx.cli(['mcp', 'remove', name, '-s', scope], { quiet: true, expect: MCP_ABSENT })) return;
        ctx.log(`  mcp pruned: ${name}`);
        if (scope === 'project') ctx.retiredServers.projectPruned = true;
        const back = addBack(name);
        if (back && !retiredBack(ctx, name, scope, back)) ctx.log(`    add it back: ${back.split('<scope>').join(scope)}`);
    };
    for (const name of retired)
        if (mayPrune(name, ctx.cliScope)) prune(name, ctx.cliScope);
    // F7 (R22g): a user-scope FULL copy route registered in THIS project's .mcp.json (C10), which the loop above never
    // reaches from a user-scope run - so the stack's own rows there go too. I-F7-1: never a bare `playwright` - its
    // identity is the package name only, so one in the file is the user's own (often a committed team file), and it keeps
    // its approval.
    if (ctx.cliScope === 'user')
    {
        const held = registrationsAt(ctx, 'project');
        if (held.servers.playwright) ctx.mcpForeign.set('playwright', 'project');
        const names = retired.filter((name) => name !== 'playwright');
        // An unreadable file is said once (registrationOf's line) and nothing in it is removed.
        if (held.state === 'unreadable') registrationOf(ctx, names[0] ?? '', 'project');
        for (const name of names)
            if (held.servers[name] && mayPrune(name, 'project')) prune(name, 'project');
    }
}

// A retired server's add-back line, taken into the run's ONE block when it registers the server (`claude mcp add-json`, the
// 2.10.1 retirements): true when taken. Any other add-back (a 2.0.0 cut, a third-party pick) prints beside its prune line.
export function retiredBack(ctx: Ctx, name: string, scope: string, line: string): boolean
{
    if (!/^claude mcp add-json /.test(line)) return false;
    const block = ctx.retiredServers;
    if (!block.removed.includes(name)) block.removed.push(name);
    const resolved = line.split('<scope>').join(scope);
    if (!block.backs.has(resolved)) block.backs.set(resolved, { scope, server: (/^claude mcp add-json --scope \S+ (\S+) /.exec(resolved) || [])[1] });
    return true;
}

// The names whose approval leaves enabledMcpjsonServers / disabledMcpjsonServers: every name the stack ever registered,
// except one .mcp.json still holds after the retire step - the user's add-back, a row kept as theirs - and one kept as the
// user's own there (A-M3). A .mcp.json that cannot be read is no proof a name is gone: every approval stays.
export function retiredApprovals(ctx: Ctx): string[]
{
    const held = mcp.registrationsAt({ scope: 'project', mcpFile: ctx.mcpFile, projectRoot: ctx.projectRoot });
    if (held.state === 'unreadable') return [];
    return [...new Set([...ctx.manifest.retired.mcps, ...mcp.PW_SERVERS, ...ctx.legacyMcps])]
        .filter((n) => ctx.mcpForeign.get(n) !== 'project' && !Object.hasOwn(held.servers, n));
}

// THE RETIRED SERVERS' REST (spec N4): what an earlier release wrote beside its servers, taken back on the first update past
// the retirement - Claude's own memory switch-off, the deniedMcpServers rows, a .mcp.json the prune left empty - then the one
// block that says what went, how to add each back and where its data stayed.
export function retiredServersStep(ctx: Ctx, mcpBefore: ReturnType<typeof mcp.snapshotMcp>): void
{
    ctx.memoryLift = liftMemorySwitchOff({ sourceDir: ctx.source.dir, stampFile: ctx.stampFile, legacyUnstamped: ctx.legacyUnstamped, claudeDir: ctx.claudeDir, scope: ctx.args.scope, ledger: ctx.ledger, memory: ctx.args.memory || null, writerFollows: true, log: ctx.log, note: ctx.note });
    liftMcpDenied(ctx);
    dropEmptiedMcpJson(ctx, mcpBefore);
    sayRetiredServers(ctx);
}

// 2.0.0 to 2.10.0 switched Claude's own memory off (`autoMemoryEnabled: false`) once its memory server held the notes, in the
// run's own settings file (settingsTarget - never the account's). The server is gone, so the switch-off goes: on the first
// update or uninstall past the memory server's retirement (the stamp's release before its row's `retiredIn`, or a pre-stamp
// install whose installer wrote it too), from this run's file alone. A switch-off set after that is the user's and stays.
// E-batch mcp-A6: a file that cannot be read is retried - the answer is the settings file the stamp's `memory-lift: pending`
// line names ('' when nothing is left to lift), and a later run at the scope that writes that file lifts it whatever the
// stamp's release. A run at another scope carries the line as it was.
export function liftMemorySwitchOff({ sourceDir, stampFile, legacyUnstamped = false, claudeDir, scope, ledger = null, memory = null, writerFollows = false, log, note }: LiftOptions): string
{
    const row = readRetiredPlugins(sourceDir).find((r) => r.name === 'alfred-memory');
    const last = stampLayer.readVersion(stampFile);
    const file = settings.settingsTarget(claudeDir, scope);
    const pending = stampLayer.readMemoryLift(stampFile);
    const retry = pending === path.basename(file);
    if (!row || !row.retiredIn || !((last && compareVersions(last, row.retiredIn) < 0) || legacyUnstamped || retry)) return pending;
    if (!fs.existsSync(file)) return '';
    // Custom memory's switch-off (the writer's memory pass) is ledgered; the old server's never was.
    if (Object.hasOwn(((ledger && ledger.settings) || {})[path.basename(file)] || {}, 'autoMemoryEnabled')) return '';
    let data;
    let fileText;
    try { ({ data, text: fileText } = settings.readSettings(file)); }
    catch (err) { note(`${(err as Error).message} - autoMemoryEnabled was not checked there; the next update checks it again`); return path.basename(file); }
    if (data.autoMemoryEnabled !== false) return '';
    // An unread variables file may hold the custom memory this switch serves: a writing run leaves it and checks again next time.
    if (writerFollows && !memory && layout.heldUnread(path.dirname(claudeDir), { env: {} })) return path.basename(file);
    delete data.autoMemoryEnabled;
    fs.writeFileSync(file, stringifyLike(data, formatOf(fileText)));
    // Custom memory chosen for this file: the writer pass after this puts the switch-off straight back, ledgered, with its own
    // 'written' line - a 'removed' line before it would contradict it (fix-pass review m4). The choice sits where the writer
    // reads it: settings.local.json over settings.json, a --memory answer over both.
    const envOf = (obj: { env?: unknown } | null | undefined) => (obj && obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env) ? obj.env as Record<string, string | undefined> : {});
    let beside: Record<string, string | undefined> = {};
    try { beside = envOf(settings.readSettings(path.join(claudeDir, scope === 'local' ? 'settings.json' : 'settings.local.json')).data); }
    catch { /* an unreadable sibling holds no choice the writer reads */ }
    const elsewhere = scope !== 'local' && Object.hasOwn(beside, 'ALFRED_CODE_MEMORY');
    // The merged view (D4): settings.local.json over variables.json over settings.json.
    const own = variables.read(variables.fileOf(path.dirname(claudeDir), { env: {} })).values;
    const chosen = memory || (scope === 'local' ? { ...beside, ...own, ...envOf(data) } : { ...envOf(data), ...own, ...beside }).ALFRED_CODE_MEMORY;
    if (writerFollows && chosen === 'custom' && !elsewhere) return '';
    log(`  ${path.basename(file)}: autoMemoryEnabled: false removed - the stack switched Claude's own memory off for its memory server, which it ships no more; set it back to keep it off`);
    return '';
}

// The deniedMcpServers rows an earlier release wrote (the stamp's mcp-denied line) switched a broader-scope stack server off
// here. The stack ships none now, so each goes - unless a broader registration under the name is still there (a user-scope
// row the update at that scope has not taken yet), which the row keeps off in this project until it is gone. A file that
// cannot be read keeps its rows, as recorded.
function liftMcpDenied(ctx: Ctx): void
{
    const prior = ctx.mcpDenied.prior;
    if (!prior.length) return;
    const regs = (scope: string) => mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
    const holder = (row: { scope: string, name: string }) => (row.scope === 'local' ? ['project', 'user'] : ['user'])
        .find((scope) => { const r = regs(scope); return r.state === 'unreadable' || Object.hasOwn(r.servers, row.name); });
    const kept = [];
    for (const scope of ['project', 'local'])
    {
        const rows = prior.filter((row) => row.scope === scope);
        if (!rows.length) continue;
        const file = path.join(ctx.claudeDir, scope === 'local' ? 'settings.local.json' : 'settings.json');
        const lift: string[] = [];
        for (const row of rows)
        {
            const at = holder(row);
            if (!at) { lift.push(row.name); continue; }
            kept.push(row);
            ctx.log(`  ${path.basename(file)}: deniedMcpServers keeps ${row.name} - a ${at}-scope registration of it is still there, and this entry keeps it off in this project until it goes`);
        }
        if (lift.length && !settings.applyMcpDeny({ file, lift, why: `the stack ships no MCP server since ${retiredSince(ctx)}`, log: ctx.log, note: ctx.note }))
            kept.push(...rows.filter((row) => lift.includes(row.name)));
    }
    ctx.mcpDenied.now = kept;
}

// The release the servers were retired in - the core's retirement rows' `retiredIn` (2.10.1).
function retiredSince(ctx: Ctx): string
{
    return (readRetiredPlugins(ctx.source.dir).find((r) => r.name === 'alfred-navigation') || {}).retiredIn || 'this release';
}

// Whether this run is the first past the servers' retirement: the stamp's release before it, or a pre-stamp install whose
// installer wrote the same. What an earlier release left beside its servers is the stack's only then.
export function serversRetireDue(ctx: Ctx): boolean
{
    const since = retiredSince(ctx);
    const last = stampLayer.readVersion(ctx.stampFile);
    return Boolean(ctx.legacyUnstamped) || Boolean(/^\d/.test(since) && last && compareVersions(last, since) < 0);
}

// A .mcp.json the prune just emptied held nothing but the stack's registrations - an earlier release made it: it goes, the
// way uninstall takes it. Another top-level key, or a server left in it, keeps the file - judged by the file as the run found
// it, since `claude mcp remove` writes back mcpServers alone and keepMcpOrder puts the rest back last (final review A1).
function dropEmptiedMcpJson(ctx: Ctx, before: ReturnType<typeof mcp.snapshotMcp>): void
{
    if (!ctx.retiredServers.projectPruned) return;
    if (!before || !before.data || typeof before.data !== 'object' || Object.keys(before.data).some((k) => k !== 'mcpServers')) return;
    const now = mcp.snapshotMcp(ctx.mcpFile);
    if (!now || !isDeepStrictEqual(now.data, { mcpServers: {} })) return;
    fs.rmSync(ctx.mcpFile, { force: true });
    ctx.log('  .mcp.json removed - it held nothing but the stack\'s registrations');
}

// What a retired server left in place, named in the block - never moved or deleted: the navigation index, the browser
// profiles and the mobile captures under the data root (or their 2.0.0 homes), and the memory database the install pointed
// at (ALFRED_CODE_MEMORY_DB, read before the env pass takes the key), else its folder.
function serverDataLeft(ctx: Ctx): string[]
{
    const root = ctx.dataInfo.root || '.alfred';
    const here = (rel: string) => fs.existsSync(path.join(ctx.projectRoot, rel));
    const out = [];
    const navigation = [`${root}/serena`, '.serena'].filter(here);
    if (navigation.length) out.push(`the navigation index ${navigation.map((d) => `${d}/`).join(', ')}`);
    const profiles = mcp.PW_ENGINES.flatMap((e) => [`${root}/${e}-control`, `${root}/browser/${e}`, `.playwright/${e}`]).filter(here);
    if (profiles.length) out.push(`the browser profile${profiles.length > 1 ? 's' : ''} ${profiles.map((d) => `${d}/`).join(', ')}`);
    if (here(`${root}/mobile-control`)) out.push(`the mobile-control captures ${root}/mobile-control/`);
    const home = (p: unknown) => String(p).replace(/^~(?=[\\/])/, ctx.home);
    const db = ['settings.local.json', 'settings.json'].map((n) => ((readJson(path.join(ctx.claudeDir, n)) || {}).env || {}).ALFRED_CODE_MEMORY_DB).find(Boolean);
    const folders = [`${root}/.alfred-memory`, '~/.alfred-memory', '~/.memory-mcp']
        .filter((d) => fs.existsSync(d.startsWith('~') ? home(d) : path.join(ctx.projectRoot, d)));
    if (db && fs.existsSync(path.resolve(ctx.projectRoot, home(db)))) out.push(`the memory database ${db}`);
    else if (folders.length) out.push(`the memory database folder ${folders.map((d) => `${d}/`).join(', ')}`);
    return out;
}

// THE ONE BLOCK: printed by the run that took a server out, never by a run with nothing to take - the names that went, the
// record that keeps each as it shipped, one add-back line per server (none for a name this scope already registers), and
// the data left in place. Its lines start with the markers update's log read carries (`mcp <word>: the|kept`, `add it back:`).
function sayRetiredServers(ctx: Ctx): void
{
    const block = ctx.retiredServers;
    if (!block.removed.length) return;
    const record = 'stack/mcp/original-mcps.json';
    ctx.log(`  mcp servers: the stack ships none since ${retiredSince(ctx)} - removed here: ${block.removed.join(', ')}; each as it shipped is in ${record} (https://github.com/${BRAND.slug}/blob/main/${record}), and its line below adds it back`);
    for (const [line, { scope, server }] of block.backs)
        if (!(server && Object.hasOwn(registrationsAt(ctx, scope).servers, server))) ctx.log(`    add it back: ${line}`);
    const data = serverDataLeft(ctx);
    if (data.length) ctx.log(`  mcp data: kept where it was - ${data.join(', ')}; the stack no longer reads it, but a server added back with its line above does, and so may another project still on an older release - delete it only once neither needs it`);
}
