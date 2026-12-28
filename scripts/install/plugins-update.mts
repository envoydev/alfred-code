// THE PLUGIN LAYER, update - the update pass and its read-back, the stale retired keys, the plugins no install record reaches and the
// safe floors.

import fs from 'node:fs';
import path from 'node:path';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { BRAND, alwaysOn } from './brand.mts';
import { projectKey, scopeFor, scopesOf, adminOwned, updateEvery, doubledLine, fieldOf, bareName, offByUser, effectiveOn } from './plugins-routes.mts';
import type { PluginRow, RetiredRow, Logger, Release, IsOn, Cli, MarketplaceRow, Floor } from './plugins-types.mts';
import { FORMER_HOOKS_ENTRY, SETTINGS_SCOPES } from './plugins-constants.mts';
import { retiredSpec, refreshMarketplaces } from './plugins-install.mts';
import { putFile } from './settings-files.mts';

// A retired SERVER plugin's key the project's own settings files still switch on while no install of it reaches this project
// (a teammate's committed `alfred-navigation@envoydev`): Claude Code would look for a plugin the marketplace no longer lists.
// The key goes - only for a row whose add-back registers the server (`claude mcp add-json`), only where `rows` (every scope's
// listing, before the prune) holds no row of that spec, and never on a listing that could not be read (`blind`). A row the
// prune just uninstalled was reached, and the CLI takes its key with it. A file closed to a write keeps the key, named, and the
// next run tries again.
export function dropStaleRetired({ rows = [], blind = false, retiredRows = [], market = BRAND.marketplace, claudeDir, log = () => {}, note = () => {} }: { rows?: PluginRow[], blind?: boolean, retiredRows?: RetiredRow[], market?: string, claudeDir: string, log?: Logger, note?: Logger }): string[]
{
    if (blind) return [];
    const specs = retiredRows.filter((r) => r && /^claude mcp add-json /.test(String(r.addBack || '')))
        .map((r) => ({ spec: retiredSpec(r.name, market, retiredRows), since: r.retiredIn }))
        .filter(({ spec }) => !rows.some((x) => `${x.name}@${x.marketplace}` === spec));
    const dropped: string[] = [];
    for (const name of ['settings.json', 'settings.local.json'])
    {
        const file = path.join(claudeDir, name);
        if (!fs.existsSync(file)) continue;
        let data;
        let text;
        try { text = fs.readFileSync(file, 'utf8'); data = parseJson(text); }
        catch { note(`${name} could not be read - a retired server plugin's enabledPlugins key there was left as it is`); continue; }
        const on = data && typeof data === 'object' && !Array.isArray(data) ? data.enabledPlugins : null;
        if (!on || typeof on !== 'object' || Array.isArray(on)) continue;
        const gone = specs.filter(({ spec }) => Object.hasOwn(on, spec));
        if (!gone.length) continue;
        for (const { spec } of gone) delete on[spec];
        if (!Object.keys(on).length) delete data.enabledPlugins;
        // Through the settings writer's record: a tracked settings.json this empties is the run's own change, and goes with it.
        try { putFile(file, stringifyLike(data, formatOf(text))); }
        catch (err)
        {
            note(`${name}: enabledPlugins entry ${gone.map(({ spec }) => spec).join(', ')} could not be removed (${(err as Error).message}) - make the file writable; the next run tries again`);
            continue;
        }
        for (const { spec, since } of gone)
        {
            dropped.push(spec);
            log(`  ${name}: enabledPlugins entry ${spec} removed - the stack retired that plugin in ${since} and no install of it reaches this project`);
        }
    }
    return dropped;
}

// Whether an install record's projectPath is this project's: compared as given and as the file system resolves it
// (macOS /var is /private/var).
function ownProject(projectRoot: string): (projectPath: string) => boolean
{
    const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
    const here = new Set([projectKey(projectRoot), projectKey(real(projectRoot))]);
    return (projectPath) => here.has(projectKey(projectPath)) || here.has(projectKey(real(projectPath)));
}

// The plugin ids an install record reaches in this project: an account-wide record (no projectPath), or this project's
// own (ownProject).
function reachedIds(rows: { id?: unknown, projectPath?: unknown }[], projectRoot: string): Set<string>
{
    const ours = ownProject(projectRoot);
    return new Set(rows.filter((r) => r && r.id && (!r.projectPath || ours(String(r.projectPath)))).map((r) => String(r.id)));
}

// The third-party marketplaces THIS run needs registered: the source each installed plugin's
// manifest row names. A source for a plugin the run does not install is never added to the account.
export function extraMarketplaces(rows: { id?: string, marketplace?: string }[] | null | undefined, set: string[]): string[]
{
    return [...new Set((rows || []).flatMap((r) => (r.marketplace && r.id !== undefined && set.includes(r.id) ? [r.marketplace] : [])))];
}

// UPDATE: adopt, enable, update, then READ THE VERSIONS BACK. An absent plugin is INSTALLED here, so
// its marketplace is registered first, exactly as the install pass does. `fresh` names what this run
// installed already (a rename or a move): it is not touched again, and it is ENABLED - its install
// said so, while the listing's own flag can read a fresh project-scope install as disabled
// (docs/plugin-cli-evidence.md S22). Every plugin is updated at EACH scope it is installed
// at (`rows`, every scope's) - the admin's managed row included, the one call that scope takes - while an
// enable runs only where this project loads it, never at managed scope.
export function updatePlugins({ plugins, scope, scopes = {}, marketplaces = [], before = [], rows = before, after, fresh = [], restored = [], refreshed = new Set(), release = null, isOn = () => undefined, cli, log = () => {}, note = () => {} }: { plugins: string[], scope: string, scopes?: Record<string, string>, marketplaces?: string[], before?: PluginRow[], rows?: PluginRow[], after?: PluginRow[] | (() => PluginRow[]) | undefined, fresh?: string[], restored?: string[], refreshed?: Set<string>, release?: Release | null, isOn?: IsOn, cli: Cli, log?: Logger, note?: Logger }): string[]
{
    for (const mp of marketplaces) cli(['plugin', 'marketplace', 'add', mp], { quiet: true });
    refreshMarketplaces({ plugins, cli, refreshed });
    for (const spec of plugins)
    {
        if (fresh.includes(spec)) continue;
        const pscope = scopeFor(spec, scope, before, scopes);
        const every = scopesOf(rows, spec);
        if (adminOwned(rows, spec))
        {
            log(`plugin [managed]: ${spec} - installed by your organization's managed settings, updated only`);
            updateEvery(spec, every, { cli, log, quiet: false, rows, release });
            continue;
        }
        const doubled = doubledLine(rows, spec, scope, isOn);
        if (doubled) log(doubled);
        if (!fieldOf(before, spec, 'version'))
        {
            log(`plugin install [${pscope}]: ${spec}`);
            cli(['plugin', 'install', spec, '--scope', pscope, '-y']);
        }
        // The core is locked on (brand.mts alwaysOn): its flag is no reason to act (S22), and a core the
        // full copy route switched off came back through restoreStoodDown already - `restored`, whose
        // listing flag is stale now. A user-disabled claude-hud stays off (USER_OFF_WINS).
        else if (fieldOf(before, spec, 'enabled') === false && !alwaysOn(bareName(spec)) && !offByUser(spec, before) && !restored.includes(spec))
        {
            log(`plugin enable [${pscope}]: ${spec} (installed but disabled)`);
            // A stale listing flag (S22) makes this a no-op enable, which exits 1 saying 'Plugin "<spec>" is
            // already enabled at <scope> scope' (measured on 2.1.282, project and user scope - M8, R132).
            cli(['plugin', 'enable', spec, '--scope', pscope], { expect: /is already enabled/ });
        }
        updateEvery(spec, every.includes(pscope) ? every : [pscope, ...every], { cli, log, quiet: false, rows, release });
    }

    const now = typeof after === 'function' ? after() : (after || []);
    const report: string[] = [];
    for (const spec of plugins)
    {
        const name = bareName(spec);
        const was = fieldOf(before, spec, 'version');
        const is = fieldOf(now, spec, 'version');
        let line;
        if (fresh.includes(spec)) line = `  plugin ${name}: ${is ? `${is} (installed this run)` : 'installed this run'}`;
        else if (!is) line = `  plugin ${name}: NOT installed - the install above did not take (is the marketplace reachable?)`;
        else if (fieldOf(now, spec, 'enabled') === false && !alwaysOn(name)) line = `  plugin ${name}: ${is} but DISABLED - 'claude plugin enable ${spec}' turns it back on`;
        else if (!was) line = `  plugin ${name}: ${is} (installed this run)`;
        else if (was !== is) line = `  plugin ${name}: ${was} -> ${is}`;
        else line = `  plugin ${name}: ${is} (already newest)`;
        log(line);
        report.push(line);
    }
    return report;
}

// `claude plugin marketplace list --json` -> its rows (evidence S7), or [] for anything unreadable.
export function parseMarketplaces(json: unknown): MarketplaceRow[]
{
    try { const rows = typeof json === 'string' ? JSON.parse(json) : json; return Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : []; }
    catch { return []; }
}

// The marketplace's OWN plugins under the stack key - alfred-mods, alfred-tools, any the owner lists there later. They
// are not the stack's: a row of one is never uninstalled with the stack nor read back as a stack entry. The stack owns
// only the core, the hooks entry folded into it in 2.0.0 and the plugins a release retired (meta/retired-plugins.json and
// the manifest's retired.plugins, which update prunes on their own route); every other name under the key is foreign.
// Read from the snapshot alone, so no catalog file is needed: the catalog left this repo for BRAND.catalog
// (2026-11-14), and a missing or unreadable retired list only narrows what the stack claims - the safe side, since a
// foreign row is left installed.
export function foreignEntries(sourceDir: string): { has: (name: unknown) => boolean, owned: Set<string> }
{
    const owned = new Set([BRAND.core, FORMER_HOOKS_ENTRY]);
    const add = (names: unknown) => { for (const n of Array.isArray(names) ? names : []) if (typeof n === 'string' && n) owned.add(n); };
    try { add(((parseJson(fs.readFileSync(path.join(sourceDir, 'meta', 'stack-manifest.json'), 'utf8')).retired) || {}).plugins); }
    catch { /* no manifest: the core alone is the stack's */ }
    try
    {
        const rows = parseJson(fs.readFileSync(path.join(sourceDir, 'meta', 'retired-plugins.json'), 'utf8')).plugins;
        add((Array.isArray(rows) ? rows : []).map((r) => r && r.name));
    }
    catch { /* no retired list: nothing more is the stack's */ }
    return { has: (name: unknown) => !owned.has(String(name)), owned };
}

// The plugins THIS project's settings switch on that no install record reaches (audit 2026-10-10, session 5e550101: a
// project's settings enabled a browser engine, the capabilities rule listed it, and the only record was another
// project's - the session had no browser tools and nothing said why). The settings' word is effectiveOn's, over the
// three files the CLI writes; a record reaches when parsePluginList keeps it (this project's own, or an account-wide
// one). `listing` is `claude plugin list --json`'s text. Each entry: the spec, the file that switches it on, and how
// many other projects hold a record of it. A plugin a REGISTERED marketplace lists with a relative-path source loads
// from that marketplace's copy with no install record (audit 2026-10-14 PL14, measured on 2.1.300: a SessionStart hook
// of such a plugin fired with `plugin list` empty, and with its only record another project's; a marketplace declared
// in project settings alone loaded nothing) - so it is reached. `marketplaces` is `claude plugin marketplace list
// --json`'s rows; with none, every spec needs a record, the reading before the measurement.
export function unreachedPlugins({ listing, projectRoot, configDir, marketplaces = [] }: { listing: string, projectRoot: string, configDir: string, marketplaces?: unknown }): { spec: string, file: string, elsewhere: number }[]
{
    const claudeDir = path.join(projectRoot, '.claude');
    const files = { local: path.join(claudeDir, 'settings.local.json'), project: path.join(claudeDir, 'settings.json'), user: path.join(configDir, 'settings.json') };
    const enabledIn = (file: string) =>
    {
        try { const e = parseJson(fs.readFileSync(file, 'utf8')).enabledPlugins; return e && typeof e === 'object' && !Array.isArray(e) ? e : {}; }
        catch { return {}; }
    };
    const enabled = Object.fromEntries(Object.entries(files).map(([scope, file]) => [scope, enabledIn(file)]));
    const isOn: IsOn = (spec, scope) => (typeof enabled[(scope as string)][spec] === 'boolean' ? enabled[(scope as string)][spec] : undefined);
    let rows: { id?: unknown, projectPath?: unknown }[] = [];
    try { const data = JSON.parse(listing); rows = Array.isArray(data) ? data : (data && Array.isArray(data.installed) ? data.installed : []); }
    catch { rows = []; }
    // parsePluginList's reach - a row with no projectPath is account-wide, one with a projectPath is that project's
    // (ownProject).
    const ours = ownProject(projectRoot);
    const reached = reachedIds(rows, projectRoot);
    const catalogs = new Map();
    const fromCatalog = (spec: string): boolean =>
    {
        const at = spec.lastIndexOf('@');
        if (at <= 0) return false;
        const [name, key] = [spec.slice(0, at), spec.slice(at + 1)];
        if (!catalogs.has(key))
        {
            const row = parseMarketplaces(marketplaces).find((r) => r.name === key);
            const dir = row && (row.installLocation || row.path);
            let entries = [];
            try { entries = dir ? parseJson(fs.readFileSync(path.join(dir, '.claude-plugin', 'marketplace.json'), 'utf8')).plugins || [] : []; }
            catch { entries = []; }
            catalogs.set(key, Array.isArray(entries) ? entries : []);
        }
        return catalogs.get(key).some((e: { name?: unknown, source?: unknown }) => e && e.name === name && typeof e.source === 'string' && e.source.startsWith('./'));
    };
    const out: { spec: string, file: string, elsewhere: number }[] = [];
    for (const spec of [...new Set(Object.values(enabled).flatMap((e) => Object.keys(e)))].sort())
    {
        const scope = SETTINGS_SCOPES.find((s) => isOn(spec, s) !== undefined);
        if (!scope || effectiveOn(isOn, spec) !== true || reached.has(spec) || fromCatalog(spec)) continue;
        const elsewhere = rows.filter((r) => r && r.id === spec && r.projectPath && !ours(String(r.projectPath))).length;
        out.push({ spec, file: files[scope], elsewhere });
    }
    return out;
}

// THE SAFE FLOOR (PL-04 of the 2026-11-03 plugins audit: claude-hud below 0.15.0 is inside two HIGH advisories, and a
// third-party marketplace does not auto-update). The floor is DATA - a `floor` on a meta/stack-manifest.json plugin row
// ({ version, advisories, severity, why }) - read from the snapshot (or the plugin root, for status), never a constant.
export function pluginFloors(sourceDir: string): Record<string, Floor>
{
    let rows;
    try { rows = parseJson(fs.readFileSync(path.join(sourceDir, 'meta', 'stack-manifest.json'), 'utf8')).plugins; }
    catch { return {}; }
    const out: Record<string, Floor> = {};
    for (const r of Array.isArray(rows) ? rows : [])
        if (r && typeof r.id === 'string' && r.floor && typeof r.floor === 'object' && /^\d+\.\d+\.\d+$/.test(String(r.floor.version || ''))) out[r.id] = r.floor;
    return out;
}

const xyz = (v: unknown): number[] => (/^(\d+)\.(\d+)\.(\d+)/.exec(String(v || '').trim()) || []).slice(1).map(Number);
// One line per listing row (parsePluginList's shape) whose plugin has a floor: `!!` under it, naming the advisories and
// the update at the row's own scope; a version that is no x.y.z is said as not judged. At or past the floor, nothing.
export function floorLines({ rows = [], floors = {} }: { rows?: PluginRow[], floors?: Record<string, Floor> }): string[]
{
    const lines: string[] = [];
    const seen = new Set();
    for (const r of rows || [])
    {
        if (!r || !r.name) continue;
        const spec = `${r.name}@${r.marketplace || ''}`;
        const f = floors[spec];
        const key = `${spec}@${r.scope || ''}`;
        if (!f || seen.has(key)) continue;
        seen.add(key);
        const have = xyz(r.version);
        const want = xyz(f.version);
        if (!have.length) { lines.push(`floor: ${spec} ${r.version || '?'} - not a version, so the safe floor ${f.version} is not judged`); continue; }
        const at = have.findIndex((n, i) => n !== want[i]);
        if (at < 0 || (have[at] as number) > (want[at] as number)) continue;
        const advisories = (Array.isArray(f.advisories) ? f.advisories : []).join(', ');
        lines.push(`!! ${spec} ${r.version} is under its safe floor ${f.version}${advisories ? ` - ${advisories}` : ''}${f.severity ? ` (${f.severity})` : ''}: ${f.why || 'a known security fix'} - update it: claude plugin update ${spec} --scope ${r.scope || 'user'}`);
    }
    return lines;
}
