// THE PLUGIN LAYER, install - the closure and the plugin set, the marketplaces, the install pass, the full copy route's stand-down and its
// switch back, the moves between scopes and the prune of retired plugins.

import fs from 'node:fs';
import { BRAND, marketOf, marketKey } from './brand.mts';
import { corePluginOn, bareName, scopesOf, adminOwned, updateEvery, servedBroader, doubledLine, scopedItem, scopeFor, offByUser, fieldOf, isManaged, effectiveOn, overrideScope, leftAt, itemScope } from './plugins-routes.mts';
import type { RouteFlags, Logger, Cli, EnvMap, PluginRow, Release, IsOn, RetiredRow, StoodDown } from './plugins-routes.mts';

export const OFFICIAL_MARKETPLACE = 'anthropics/claude-plugins-official';
const STACK_MARKETPLACE = BRAND.catalog;

// The plugins every install carries beside the core from ANOTHER marketplace - required, never a pick
// (R27). None since 2.2.0: claude-hud is an optional pick, recommended (meta/recommendations.json
// always.plugins), the user's ruling of 2026-10-06 - only the core is required.
// Never a `dependencies` entry of the core either: `claude plugin update` over an older core installs none a
// release adds, and a plugin missing one is disabled at load, its commands with it (measured on 2.1.280).
export const CORE_DEP_PLUGINS: string[] = [];
const HUD_SPEC = 'claude-hud@claude-hud';

// The stack's own closure for this run. Returns the entries to enable, the library items copied, and
// the routes as they stand AFTER any fallback - the caller reads those, never the env again.
export function resolveStackPlugins({ routes, selection, runSelection, log = () => {} }: { routes: RouteFlags, selection: unknown, runSelection: (selection: unknown) => { entries?: string[], copy?: string[] }, log?: Logger }): { entries: string[], extraSkills: string[], extraAgents: string[], routes: RouteFlags }
{
    if (!routes.skills) return { entries: [], extraSkills: [], extraAgents: [], routes };

    let out;
    try { out = runSelection(selection); }
    catch (err)
    {
        const next = { ...routes, skills: false };
        log(`  !! ${(err as Error).message} - skills and agents stay on the copy route`);
        return { entries: [], extraSkills: [], extraAgents: [], routes: next };
    }

    const entries = (out.entries || []).filter(Boolean);
    const extraSkills: string[] = [];
    const extraAgents: string[] = [];
    for (const line of out.copy || [])
    {
        if (line.startsWith('skill ')) extraSkills.push(line.slice(6));
        else if (line.startsWith('agent ')) extraAgents.push(line.slice(6));
    }
    log(`plugins carry ${entries.length} entr(ies); library copied: ${extraSkills.length} skill(s), ${extraAgents.length} agent(s)`);
    return { entries, extraSkills, extraAgents, routes };
}

// The SELECTION lines `selection-plugins.js` reads, built from what each route actually needs.
export function selectionLines({ routes, skills = [], agents = [] }: { routes: RouteFlags, skills?: (string | { name: string })[], agents?: (string | { file: string })[] }): string[]
{
    const lines: string[] = [];
    if (routes.skills)
    {
        for (const s of skills) lines.push(`skill ${typeof s === 'string' ? s.split('|').pop() : s.name}`);
        for (const a of agents) lines.push(`agent ${String(typeof a === 'string' ? a.split('::')[0] : a.file).replace(/\.md$/, '')}`);
    }
    return lines;
}

// Everything this run hands to `claude plugin install`, in order: the third-party picks, then the
// stack's own entries (the core first, so the hooks it carries resolve in the same run that prunes
// the copied hooks they replace), then the core's companions. The hooks ride the CORE (2.0.0, 'Fold
// into core') whenever it is on - the selection names it on the skills route, and the hooks route alone
// puts it here. `coreDeps` join on every route - on the full copy route nothing else would bring them
// either.
export function pluginSet({ routes, thirdParty = [], stackEntries = [], coreDeps = [], market = BRAND.marketplace }: { routes: RouteFlags, thirdParty?: string[], stackEntries?: string[], coreDeps?: string[], market?: string }): string[]
{
    const stack: string[] = [];
    if (corePluginOn(routes))
    {
        if (!stackEntries.some((spec) => bareName(spec) === BRAND.core)) stack.push(`${BRAND.core}@${market}`);
        stack.push(...stackEntries);
    }
    return [...thirdParty, ...stack, ...coreDeps];
}

// Every run installs the LATEST. `plugin install name@mp` refreshes its own marketplace, but it never
// moves a plugin that is already installed, and `plugin update` reads the local catalog as it stands
// (code.claude.com/docs/en/plugins/loading, 'When Claude Code refreshes a marketplace before an install'; a
// third-party marketplace, this one included, has auto-update OFF by default - code.claude.com/docs/en/discover-plugins,
// 'Keep plugins updated') - so each marketplace the run's specs name is refreshed
// here, once per run: `refreshed` carries the names an earlier pass already did.
export function refreshMarketplaces({ plugins, cli, refreshed = new Set() }: { plugins: string[], cli: Cli, refreshed?: Set<string> }): void
{
    for (const spec of plugins)
    {
        const mp = String(spec).split('@')[1];
        if (!mp || refreshed.has(mp)) continue;
        cli(['plugin', 'marketplace', 'update', mp], { quiet: true });
        refreshed.add(mp);
    }
}

// THE STACK'S MARKETPLACE KEY for this run. An install keeps the key it was registered under, and a
// second registration of the slug would list the stack twice - so the add runs only where the key is
// the current one: a no-op when it is registered already, the registration on a fresh account, whose
// key is then whatever the add actually produced (read back).
export function stackMarket({ listing = [], marketplaces = [], readMarketplaces, cli, env = {} }: { listing?: unknown, marketplaces?: unknown, readMarketplaces?: (() => unknown) | undefined, cli: Cli, env?: EnvMap }): string
{
    const found = marketOf({ listing, marketplaces, env });
    if (found.key !== BRAND.marketplace) return found.key;
    // A registration under the key already - GitHub's, or a local or fork directory the user added (F1: the CLI
    // refuses a GitHub add over a directory of the same name and the run ended on a failure line).
    if ((Array.isArray(marketplaces) ? marketplaces : []).some((m) => m && m.name === BRAND.marketplace)) return found.key;
    cli(['plugin', 'marketplace', 'add', STACK_MARKETPLACE], { quiet: true });
    if (found.known || !readMarketplaces) return found.key;
    return marketKey({ listing, marketplaces: readMarketplaces(), env });
}

// Before the run reads its snapshot: the snapshot IS the newest core entry in the plugin cache, and
// only `plugin update` puts a newer one there - a refreshed catalog alone leaves the cache where it
// was, so the run would install the release it is replacing. The CORE alone, at every scope it is
// installed at: since 2.10.1 it is the stack's one entry (lint 45), every other one it shipped is retired
// and pruned by this same run, and any other plugin the catalog lists - alfred-tools and alfred-mods, each from its own
// repo - is the user's, updated on its own (the user's ruling of 2026-10-27). Each at its OWN scope, because
// `plugin update --scope <other>` is a silent no-op. `listing` may be a function, read once.
// Returns the marketplace key the run uses.
export function refreshStackSource({ listing = [], marketplaces = [], readMarketplaces, cli, refreshed = new Set(), log = () => {}, env = {} }: { listing?: PluginRow[] | (() => PluginRow[]), marketplaces?: unknown, readMarketplaces?: (() => unknown) | undefined, cli: Cli, refreshed?: Set<string>, log?: Logger, env?: EnvMap }): string
{
    const rows = (typeof listing === 'function' ? listing() : listing) || [];
    const market = stackMarket({ listing: rows, marketplaces, readMarketplaces, cli, env });
    refreshMarketplaces({ plugins: [`${BRAND.core}@${market}`], cli, refreshed });
    for (const row of rows)
    {
        if (row.name !== BRAND.core || row.marketplace !== market || !row.version || !row.scope) continue;
        log(`plugin update [${row.scope}]: ${row.name}@${market} (before the snapshot is read)`);
        cli(['plugin', 'update', `${row.name}@${market}`, '--scope', row.scope, '-y'], { quiet: true });
    }
    return market;
}

// INSTALL: register the marketplaces, refresh them, then install each plugin at its scope - and
// update one the listing already carries, which `install` leaves where it was. A failure is noted
// and the run continues - fail-soft, like every other layer. `fresh` names what this run installed
// already (a move): nothing is left to do for it. `rows` (every scope's, parsePluginList everyScope) names
// each scope an installed plugin is updated at.
export function installPlugins({ plugins, scope, scopes = {}, marketplaces = [], before = [], rows = before, fresh = [], refreshed = new Set(), release = null, isOn = () => undefined, cli, log = () => {}, note = () => {} }: { plugins: string[], scope: string, scopes?: Record<string, string>, marketplaces?: string[], before?: PluginRow[], rows?: PluginRow[], fresh?: string[], refreshed?: Set<string>, release?: Release | null, isOn?: IsOn, cli: Cli, log?: Logger, note?: Logger }): void
{
    cli(['plugin', 'marketplace', 'add', OFFICIAL_MARKETPLACE], { quiet: true });
    for (const mp of marketplaces) cli(['plugin', 'marketplace', 'add', mp], { quiet: true });
    // The official catalog first on every run, whatever the set: Claude Code registers it only on
    // its first INTERACTIVE launch, so an install before that failed every official plugin.
    refreshMarketplaces({ plugins: ['@claude-plugins-official', ...plugins], cli, refreshed });

    for (const spec of plugins)
    {
        if (fresh.includes(spec)) continue;
        const every = scopesOf(rows, spec);
        // The admin's install (a managed row) is updated there and never doubled at another scope.
        if (adminOwned(rows, spec))
        {
            log(`plugin [managed]: ${spec} - installed by your organization's managed settings, updated only`);
            updateEvery(spec, every, { cli, log, rows, release });
            continue;
        }
        const served = servedBroader(rows, spec, scope, isOn);
        if (served)
        {
            log(`plugin [${served}]: ${spec} is already installed at ${served} scope, which serves this project - not installed again at local scope`);
            updateEvery(spec, every, { cli, log, rows, release });
            continue;
        }
        const doubled = doubledLine(rows, spec, scope, isOn);
        if (doubled) log(doubled);
        // An optional item already installed is refreshed where it lives, never doubled at the run's scope (2.2.0);
        // a required one is installed at the run's scope and every row of it updated.
        const pscope = scopedItem(spec) ? scopeFor(spec, scope, before, scopes) : scope;
        if (offByUser(spec, before))
        {
            log(`plugin [${scopeFor(spec, scope, before, scopes)}]: ${spec} is disabled - kept off, updated only`);
            updateEvery(spec, every.length ? every : [scopeFor(spec, scope, before, scopes)], { cli, rows, release });
            continue;
        }
        log(`plugin [${pscope}]: ${spec}`);
        // -y: the marketplace-command consent prompt cannot be answered when stdin is not a TTY,
        // which is every guided run.
        if (!cli(['plugin', 'install', spec, '--scope', pscope, '-y'], { expect: 'reported' })) { note(`plugin ${spec} failed`); continue; }
        if (fieldOf(before, spec, 'version'))
            updateEvery(spec, every.length ? every : [scopeFor(spec, scope, before, scopes)], { cli, rows, release });
    }
}

// A retired name's FULL spec: the stack's own plugin under the key the core is listed under, unless its row in meta/retired-plugins.json names another marketplace -
// a third-party pick the stack dropped. Never the bare name: the official catalog ships a `sentry` too.
export function retiredSpec(name: string | undefined, market: string, retiredRows: RetiredRow[] = []): string
{
    if (String(name).includes('@')) return String(name);
    const row = retiredRows.find((r) => r && r.name === name);
    return `${name}@${(row && row.marketplace) || market}`;
}

// Whether this run still prunes a retired name. A row whose add-back line reinstalls the very plugin
// the prune removes (a third-party pick the stack dropped) goes on the first update past its
// retirement only - while the last install's stamp predates `retiredIn`: from then on a row under
// that spec is the user's own, put back with that line, the rule the retired MCP registrations follow
// (mcp.dueRetired). With no stamp version the stack never installed it. Any other name - no row, an
// add-back that registers a server, no add-back at all - is pruned every run, as before.
export function retirementDue({ name, rows = [], lastVersion = '', compare }: { name: string, rows?: RetiredRow[], lastVersion?: string, compare?: (a: string, b: string) => number }): boolean
{
    const row = rows.find((r) => r && r.name === name);
    if (!row || !row.retiredIn || !/^claude plugin install /.test(String(row.addBack || ''))) return true;
    return Boolean(lastVersion) && typeof compare === 'function' && compare(lastVersion, row.retiredIn) < 0;
}

// The listing's rows with each `enabled` flag set to the settings files' word where one names the plugin
// (effectiveOn) - the flag alone reads a broader row on under a narrower scope's off, and a running
// project-scope core off (S22). A managed row keeps its flag: the admin's settings decide it.
export const withEffective = (rows: PluginRow[] | null | undefined, isOn: IsOn): PluginRow[] => (rows || []).map((r) =>
{
    if (isManaged(r.scope)) return r;
    const said = effectiveOn(isOn, `${r.name}@${r.marketplace}`);
    return said === undefined ? r : { ...r, enabled: said };
});

// The rows of `name@<market>` for each name, at any scope, that are ON: the settings file's word at the
// row's scope when it names the plugin, else the listing's flag - which read a running project-scope
// core as off (docs/plugin-cli-evidence.md S22), while a switch the file shows made already exits 1 (S28).
export function rowsOn({ rows = [], names = [], market, isOn = () => undefined }: { rows?: PluginRow[], names?: string[], market?: string, isOn?: IsOn }): PluginRow[]
{
    const on = (r: PluginRow): boolean => { const said = isOn(`${r.name}@${r.marketplace}`, r.scope); return said === undefined ? Boolean(r.enabled) : said; };
    return names.flatMap((name) => rows.filter((r) => r.name === name && r.marketplace === market && on(r)));
}

// THE FULL COPY ROUTE runs beside none of the stack's own plugins (R107): a core left enabled would run
// every hook twice and list every core seat beside its copy. A switch from a plugin route disables it
// BEFORE anything is copied - only as `name@<stack key>` (a same-named plugin of another marketplace is
// not ours) and only rows of the run's scope (a row at another scope serves
// other projects: named with its command, never disabled). A row already off is left alone, so a
// re-run calls nothing.
//
// AT USER SCOPE (I2, R132) a row serves every project of the account while the copies land in this one
// alone, so it is switched off HERE ONLY: `disable --scope project` over a user-scope install writes
// this project's enabledPlugins false, which Claude Code honours over the user row while every other
// project keeps it (measured on 2.1.282). Each off is returned as `{ scope, spec }` - the stamp's
// `stood-down` record, the one thing a switch back enables (restoreStoodDown).
export const standDownScope = (scope: string): string => (scope === 'user' ? 'project' : scope);
export function copyRouteStandDown({ rows = [], market = BRAND.marketplace, scope, isOn, cli, log = () => {}, note = () => {} }: { rows?: PluginRow[], market?: string, scope: string, isOn: IsOn, cli: Cli, log?: Logger, note?: Logger }): StoodDown[]
{
    const off: StoodDown[] = [];
    const at = standDownScope(scope);
    for (const row of rowsOn({ rows, names: [BRAND.core], market, isOn }))
    {
        const spec = `${row.name}@${market}`;
        // A BROADER row (user under a project or local run, project under a local one) is switched off here
        // alone - the override `overrideScope` names; a narrower or managed row is out of this run's reach.
        if (row.scope !== scope && !overrideScope(row.scope, scope))
        {
            log(isManaged(row.scope) ? `  ${leftAt(spec, row.scope)} - the full copy route runs beside it`
                : `  ${spec} is enabled at ${row.scope} scope, not this run's - the full copy route runs beside it; if nothing else needs it: claude plugin disable ${spec} --scope ${row.scope}`);
            continue;
        }
        // Already off in this project (a re-run): the settings file there says so.
        if (at !== row.scope && isOn(spec, at) === false) continue;
        const why = 'the full copy route carries it as copies'
            + (at !== row.scope ? `; this ${at === 'local' ? 'checkout' : 'project'} only - the ${row.scope}-scope install stays on ${row.scope === 'user' ? 'for every other project' : 'for everyone else'}` : '');
        if (cli(['plugin', 'disable', spec, '--scope', at], { quiet: true, expect: 'reported' }))
        {
            log(`plugin disabled [${at}]: ${spec} (${why})`);
            off.push({ scope: at, spec });
        }
        else note(`plugin disable failed: ${spec} - it runs beside the full copy route; disable it by hand: claude plugin disable ${spec} --scope ${at}`);
    }
    return off;
}

// THE SWITCH BACK (R116, M9): only what the full copy route switched off comes back on - the stamp's
// `stood-down` record, at the scope it was written - never a core the user switched off themselves,
// which the settings file cannot tell apart. An entry the plugin set carries and its settings file
// there still names off is enabled, leaves before the core (the stand-down's order reversed). The
// entries still owed (a failed enable) are returned for the stamp; the rest are done or moot.
export function restoreStoodDown({ record = [], plugins = [], isOn, cli, log = () => {}, note = () => {} }: { record?: StoodDown[], plugins?: string[], isOn: IsOn, cli: Cli, log?: Logger, note?: Logger }): { restored: string[], owed: StoodDown[] }
{
    const restored: string[] = [];
    const owed: StoodDown[] = [];
    for (const entry of [...record].reverse())
    {
        if (!plugins.includes(entry.spec) || isOn(entry.spec, entry.scope) !== false) continue;
        if (cli(['plugin', 'enable', entry.spec, '--scope', entry.scope], { quiet: true, expect: 'reported' }))
        {
            log(`plugin enabled [${entry.scope}]: ${entry.spec} (the full copy route switched it off here)`);
            restored.push(entry.spec);
        }
        else
        {
            owed.unshift(entry);
            note(`plugin enable failed: ${entry.spec} - it stays off here until it is enabled; the next update retries it, or: claude plugin enable ${entry.spec} --scope ${entry.scope}`);
        }
    }
    return { restored, owed };
}

// C12 (Task 8a concern 5): an install moved OFF local scope. Its settings leave settings.local.json
// (settings.mts leaveLocalScope), but a plugin row at local scope stays where only this checkout sees
// it - a clone of the project-scope install got none, and every update went on updating the local
// rows. Each spec of the run's set whose only row here is at local scope is installed at the new scope,
// then uninstalled at local; one with a row at the new scope already loses only its local row. An item the
// user gave its own scope is moveScoped's. Returns `{ moved, dropped }`: the specs installed this run, and the ones whose local row went.
export function moveLocalRows({ plugins = [], rows = [], scope, scopes = {}, cli, log = () => {}, note = () => {} }: { plugins?: string[], rows?: PluginRow[], scope: string, scopes?: Record<string, string>, cli: Cli, log?: Logger, note?: Logger }): { moved: string[], dropped: string[] }
{
    const moved: string[] = [];
    const dropped: string[] = [];
    const unLocal = (spec: string) => cli(['plugin', 'uninstall', spec, '--scope', 'local', '-y'], { quiet: true, expect: 'reported' })
        || (note(`plugin uninstall failed: ${spec} at local scope - it loads there beside the ${scope}-scope install; remove it by hand: claude plugin uninstall ${spec} --scope local`), false);
    for (const spec of plugins)
    {
        const [name, market] = String(spec).split('@');
        // An item the user gave its own scope moves there instead (moveScoped).
        if (itemScope(spec, scope, scopes)) continue;
        const mine = rows.filter((r) => r.name === name && r.marketplace === market);
        const local = mine.find((r) => r.scope === 'local');
        if (!local) continue;
        if (mine.some((r) => r.scope === scope))
        {
            if (unLocal(spec)) { log(`plugin moved [local -> ${scope}]: ${spec} (installed at ${scope} scope already - the local row went)`); dropped.push(spec); }
            continue;
        }
        if (!cli(['plugin', 'install', spec, '--scope', scope, '-y'], { quiet: true, expect: 'reported' }))
        {
            note(`plugin move failed: ${spec} - it stays at local scope; to move it: claude plugin install ${spec} --scope ${scope}, then claude plugin uninstall ${spec} --scope local`);
            continue;
        }
        unLocal(spec);
        log(`plugin moved [local -> ${scope}]: ${spec}`);
        moved.push(spec);
    }
    return { moved, dropped };
}

// A-I4 (final review A): claude-hud draws nothing until its status line is set, which /alfred-code:init
// does - so a claude-hud installed (this run, or before) with NO `statusLine` in any settings file this project
// reads (the account's, and since 2.2.0 the project's own two - a project-scope claude-hud's line is in
// settings.local.json) is said once. A statusLine that is there, whoever set it, is the user's choice; a
// claude-hud the user switched off stays off (USER_OFF_WINS); a file that cannot be read says nothing.
export function hudStatusLineMissing({ plugins = [], listing = [], settingsFile, settingsFiles = [settingsFile] }: { plugins?: string[], listing?: PluginRow[], settingsFile?: string | undefined, settingsFiles?: (string | undefined)[] }): boolean
{
    const spec = HUD_SPEC;
    if ((!plugins.includes(spec) && !fieldOf(listing, spec, 'version')) || offByUser(spec, listing)) return false;
    for (const file of settingsFiles.filter((file): file is string => Boolean(file)))
    {
        let data = {};
        try { const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); data = raw.trim() ? JSON.parse(raw) : {}; }
        catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
        if (!data || typeof data !== 'object' || Array.isArray(data) || 'statusLine' in data) return false;
    }
    return true;
}

// UPDATE: uninstall the retired plugins this project carries AT THIS RUN'S SCOPE, each by its full
// spec. A name that is not installed here is not an error, it is nothing to do. `rows` holds every
// scope (`parsePluginList` everyScope); a bare `listing` is read the same way.
//
// A USER row is every other project's install too: it stays, and the run names the command that removes
// it; a project or local row at another scope than the run's is still this project's, and goes. After
// each uninstall the row's add-back line is printed: the retirement takes the plugin, never the user's
// way back to the server. `backTo(name, scope, line)` may take a line instead (true when it did) - the run's one
// block of the 2.10.1 servers' add-back lines.
export function prunedRetired({ rows, listing, retired = [], retiredRows = [], market = BRAND.marketplace, scope, cli, backTo = null, log = () => {}, note = () => {} }: { rows?: PluginRow[] | undefined, listing?: PluginRow[] | undefined, retired?: string[], retiredRows?: RetiredRow[], market?: string, scope: string, cli: Cli, backTo?: ((name: string, scope: string, line: string) => unknown) | null, log?: Logger, note?: Logger }): string[]
{
    const all = rows || listing || [];
    const gone: string[] = [];
    const addBack = (name: string) => retiredRows.find((r) => r && r.name === name)?.addBack;
    let left: { spec: string, name: string, scope: string }[] = [];
    for (const name of [...new Set(retired)])
    {
        const spec = retiredSpec(name, market, retiredRows);
        const [bare = '', mp] = spec.split('@');
        for (const r of all.filter((x) => x.name === bare && x.marketplace === mp && x.version))
        {
            const at = r.scope || scope;
            // A project or local row in the listing is THIS project's (parsePluginList drops another project's), so
            // it goes whatever the run's scope - the user's report of 2026-10-06: the Discover tab still listed the
            // retired entries a project-scope row kept installed under a local-scope run. Only a user row is shared.
            if (isManaged(at)) log(`  ${leftAt(spec, at)} - kept`);
            else if (at !== scope && at === 'user')
                log(`  ${spec} is installed at ${at} scope, not this run's - kept for the projects that use it; the update run at that scope removes it: claude plugin uninstall ${spec} --scope ${at}`);
            else if (!left.some((x) => x.spec === spec && x.scope === at)) left.push({ spec, name: bare, scope: at });
        }
    }
    // A retired entry can declare another as a dependency and the CLI refuses to remove a dependency
    // first, so a refusal is retried once everything else in the pass has gone.
    for (let pass = 0; pass < 2 && left.length; pass++)
    {
        const next = [];
        for (const item of left)
        {
            if (cli(['plugin', 'uninstall', item.spec, '--scope', item.scope, '-y'], { quiet: true, expect: 'reported' }))
            {
                log(`  plugin pruned (retired upstream) [${item.scope}]: ${item.spec}`);
                const back = addBack(item.name);
                if (back && !(backTo && backTo(item.name, item.scope, back))) log(`    add it back: ${back.split('<scope>').join(item.scope)}`);
                // A-I2: the old local mode had the user switch the hosted server off, and nothing else turns it on.
                if (item.name === 'context7-local') log('  !! context7-local removed - if you ran /mcp disable context7 for it, run /mcp enable context7');
                gone.push(item.name);
            }
            else next.push(item);
        }
        left = next;
    }
    for (const item of left) note(`plugin uninstall failed: ${item.spec} - remove it by hand: claude plugin uninstall ${item.spec} --scope ${item.scope}`);
    return gone;
}
