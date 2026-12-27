// THE PLUGIN LAYER - what this run enables, at which scope, and what it takes back out.
//
// From Phase 3 onward the plugins ARE the delivery: the skills, agents and hooks all arrive through the
// project's own closure, and the copy route is the escape hatch. The stack ships no MCP server (2.10.1).
// So the decisions here are the install.
//
// Five rules, each one measured:
//
//   - THE CLOSURE IS COMPUTED ONCE, by `selection-plugins-command.mts`, and it is fed skill/agent lines only
//     when the skills route is on. Whatever comes back is exactly what the route needs enabled.
//   - A FAILURE TO COMPUTE IT DROPS THE ROUTE TO COPY, loudly. Half a closure would leave a project
//     with neither the plugin's copy of an item nor its own.
//   - `claude plugin update` IS A NO-OP ON A PLUGIN THAT IS NOT INSTALLED, and says nothing about
//     one that is installed but DISABLED. So update must install an absent plugin and enable a
//     parked one BEFORE it updates - measured: two added plugins still `disabled` after a run,
//     recovered by hand over eight messages and ~1.05M of context.
//   - THE PLUGIN'S OWN SCOPE WINS on update, read from the listing: `claude plugin update --scope
//     <other>` is a silent no-op, so passing the INSTALL's scope left every user-scoped plugin on
//     its old version under a project install.
//   - VERSIONS ARE READ BACK. `claude plugin update` reports success whether or not anything moved.
//
// And the scope rules every pass follows (code.claude.com/docs/en/plugins/cli-reference and /plugins/loading):
// every call names its scope (install and uninstall default to `user`); a plugin installed at several scopes
// is updated at EACH of them and the narrowest row is the one this project loads (local, project, user); an
// uninstall takes one scope's row and leaves the rest; a narrower scope switches a broader row off for itself
// alone (`overrideScope`); and a `managed` row is the admin's - updated there, never installed, removed,
// disabled or moved (`isManaged`).
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture } from './runtime.mts';
import { accountDir } from './stamp-command.mts';
import { blockingStdio } from '../../stack/hooks/hook-prelude.mts';
import { parsePluginList } from './plugins-routes.mts';
import { floorLines, pluginFloors, unreachedPlugins } from './plugins-update.mts';
import { relPosix } from '../core/paths.mts';
export { SCOPES, USER_OFF_WINS } from './plugins-constants.mts';
export { pluginRoutes, corePluginOn, committedRoutes, committedRoutesAt, sharedSkillsKeyAt, seatsSwitch, ledgerEnvOf, projectKey, isManaged, scopeRank, overrideScope, leftAt, parsePluginList, fieldOf, scopesOf, atRelease, itemScope, scopeFor, moveScoped, effectiveOn } from './plugins-routes.mts';
export type { Logger, IsOn, RouteFlags } from './plugins-types.mts';
export { CORE_DEP_PLUGINS, OFFICIAL_MARKETPLACE } from './plugins-install-constants.mts';
export { resolveStackPlugins, selectionLines, pluginSet, refreshMarketplaces, stackMarket, refreshStackSource, installPlugins, retirementDue, withEffective, rowsOn, standDownScope, copyRouteStandDown, restoreStoodDown, moveLocalRows, hudStatusLineMissing, prunedRetired } from './plugins-install.mts';
export { dropStaleRetired, extraMarketplaces, updatePlugins, parseMarketplaces, foreignEntries, unreachedPlugins, pluginFloors, floorLines } from './plugins-update.mts';

const ENTRY_FILE = fileURLToPath(new URL('./plugins.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// `node scripts/install/plugins.js floor [projectRoot] [--listing <file>]` - /alfred-code:status's safe-floor read
// (PL-04): floorLines over this project's listing, else `floor: none`, or `floor: unknown` when it cannot be read.
// `node scripts/install/plugins.js unreached [projectRoot] [--listing <file>] [--marketplaces <file>]` -
// /alfred-code:status's read: one `unreached: <spec>\t<settings file>\t<why>` line per plugin the settings switch on
// that loads nothing here, else `unreached: none`. Without --listing it asks `claude plugin list --json` and
// `claude plugin marketplace list --json`; a plugin listing it cannot read says so. With --listing, the marketplaces
// come from --marketplaces alone (none when it is absent), so a test never spawns the CLI.
// Whether the text is a plugin listing as the CLI prints one: an array, or an object holding it as `installed`.
function isListing(text: string): boolean
{
    try { const data: unknown = JSON.parse(text); return Array.isArray(data) || (typeof data === 'object' && data !== null && 'installed' in data && Array.isArray(data.installed)); }
    catch { return false; }
}

function main(): void
{
    blockingStdio();
    const argv = process.argv.slice(2);
    const flag = (name: string): string | null | undefined => { const i = argv.indexOf(name); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
    const listingFile = flag('--listing');
    const marketplacesFile = flag('--marketplaces');
    const [cmd, root] = argv;
    if (cmd !== 'unreached' && cmd !== 'floor') { console.error('usage: plugins.js unreached|floor [projectRoot] [--listing <file>] [--marketplaces <file>]'); process.exit(2); }
    const projectRoot = path.resolve(root || '.');
    let listing = '';
    try { listing = listingFile ? fs.readFileSync(listingFile, 'utf8') : capture('claude', ['plugin', 'list', '--json'], { cwd: projectRoot }); }
    catch { listing = ''; }
    // `floor` (PL-04): every row of this project's listing - each scope it sits at - against the floors this file's own
    // tree ships (the plugin root /alfred-code:status runs from), one line each, else `floor: none`.
    if (cmd === 'floor')
    {
        if (!isListing(listing)) { console.log('floor: unknown - the plugin listing could not be read'); process.exit(0); }
        const lines = floorLines({ rows: parsePluginList(listing, projectRoot, { everyScope: true }), floors: pluginFloors(path.join(import.meta.dirname, '..', '..')) });
        for (const line of lines) console.log(line);
        if (!lines.length) console.log('floor: none');
        process.exit(0);
    }
    let marketplaces = '[]';
    try { marketplaces = marketplacesFile ? fs.readFileSync(marketplacesFile, 'utf8') : (listingFile ? '[]' : capture('claude', ['plugin', 'marketplace', 'list', '--json'], { cwd: projectRoot })); }
    catch { marketplaces = '[]'; }
    if (!isListing(listing)) { console.log('unreached: unknown - the plugin listing could not be read'); process.exit(0); }
    const found = unreachedPlugins({ listing, projectRoot, configDir: accountDir(), marketplaces });
    for (const u of found)
    {
        const file = path.relative(projectRoot, u.file).startsWith('..') ? u.file : relPosix(projectRoot, u.file);
        console.log(`unreached: ${u.spec}\t${file}\t${u.elsewhere ? `installed for ${u.elsewhere} other project(s) only` : 'no install record'} - switched on, loads nothing here; /alfred-code:configure adds it back, or: claude plugin install ${u.spec} --scope project`);
    }
    if (!found.length) console.log('unreached: none');
}

if (IS_MAIN) Promise.resolve().then(main).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
