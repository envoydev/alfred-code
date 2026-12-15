// THE PLUGIN LAYER, routes and scopes - the types, the route a run takes (hooks and skills on a plugin or the copy route), the scope
// rules and the rows of `claude plugin list --json`. The lowest part: plugins-install.mts and plugins-update.mts import from it.

import fs from 'node:fs';
import path from 'node:path';
import { SCOPED_ITEMS } from './args.mts';
import { parseJson } from './json-file.mts';
import { valueHash, readLedger } from './stamp-command.mts';
import { envOf } from '../../stack/hooks/hook-prelude.mts';

export type EnvMap = Record<string, string | undefined>;
type LedgerEnv = Record<string, string>;
export type Logger = (line: string) => void;
export type Cli = (args: string[], options?: { quiet?: boolean, expect?: string | RegExp } | undefined) => unknown;
export type IsOn = (spec: string, scope: string | undefined) => boolean | undefined;
export type Release = { market?: string | undefined, version?: string | undefined };
export type RouteFlags = { hooks?: boolean | undefined, skills?: boolean | undefined };
export type PluginRow = { name: string, marketplace?: string | undefined, version?: string | undefined, scope?: string | undefined, enabled?: boolean | undefined };
/** A row that names its scope. */
type ScopedRow = PluginRow & { scope: string };
type ListedRow = { name: string, marketplace: string, version: string, scope: string, enabled: boolean };
export type RetiredRow = { name?: string | undefined, marketplace?: string | undefined, retiredIn?: string | undefined, addBack?: string | undefined };
export type MarketplaceRow = { name?: string | undefined, installLocation?: string | undefined, path?: string | undefined };
export type Floor = { version: string, advisories?: string[] | undefined, severity?: string | undefined, why?: string | undefined };
export type StoodDown = { scope: string, spec: string };

// claude-hud: the user's OFF wins. A user who disabled it keeps it off. Measured on Claude Code 2.1.282: `plugin update` over a user-disabled
// claude-hud leaves `enabledPlugins` false, `plugin install --scope user -y` flips it back to true - so
// a listed, disabled one is only ever updated, never enabled or re-installed. An absent one is installed.
export const USER_OFF_WINS = ['claude-hud'];
export const offByUser = (spec: string, listing: PluginRow[] | null | undefined): boolean => USER_OFF_WINS.includes(bareName(spec)) && fieldOf(listing, spec, 'enabled') === false;

// `...=false` restores the copy route - the documented contract; any other value, unset included, keeps the plugin
// route.
export const pluginRoutes = (env: EnvMap = {}): { hooks: boolean, skills: boolean } => ({
    hooks: envOf(env, 'HOOKS_VIA_PLUGIN') !== 'false',
    skills: envOf(env, 'SKILLS_VIA_PLUGIN') !== 'false',
});

export const corePluginOn = (routes: RouteFlags): boolean => Boolean(routes.hooks || routes.skills);

// C5 (R101 N6, widened by final review A): at project and user scope the routes decide COMMITTED state -
// the hooks wired in settings.json, the core switched off there on the full copy route. Claude Code puts
// settings.local.json's env into every process it starts, so a switch the runner holds there reaches
// this run looking like a deliberate one. Where the run's value IS the local file's and settings.json
// says otherwise, settings.json decides (unset = the plugin route), with one line. A shell export the
// local file does not hold is the invocation's own and stands; at local scope the local file is the
// install's own settings, so the run's value stands there too.
// The skills key reads in this order, the first that holds deciding (`skillsFrom` names it): (1) `--seats-route`,
// but not against a settings.json that sets the key at project or user scope; (2) at project and user scope the
// key settings.json holds, a shell export the local file does not hold excepted; (3) a local value `managed-env`
// records at its hash - the stack's own switch, which a plain shell or a session's stale env must not undo;
// (4) the run's env, with the C5 line for an unledgered local value. The hooks key keeps the reading above.
const SKILLS_KEY = 'ALFRED_CODE_SKILLS_VIA_PLUGIN';
const SKILLS_SUFFIX = 'SKILLS_VIA_PLUGIN';
const SKILLS_FROM = Object.freeze({ flag: 'flag', shared: 'shared', ledgered: 'ledgered', env: 'env' });
const onRoute = (value: string | undefined): boolean => value !== 'false';

function skillsRoute({ env, shared, personal, scope, ledgerEnv, flag, log }: { env: EnvMap, shared?: EnvMap | undefined, personal?: EnvMap | undefined, scope?: string | undefined, ledgerEnv?: LedgerEnv | null | undefined, flag?: string | undefined, log: Logger }): { skills: boolean, skillsFrom: string }
{
    const committed = scope === 'local' ? undefined : envOf(shared || {}, SKILLS_SUFFIX);
    if (flag && committed === undefined) return { skills: flag === 'plugin', skillsFrom: SKILLS_FROM.flag };
    const run = envOf(env, SKILLS_SUFFIX);
    const local = envOf(personal || {}, SKILLS_SUFFIX);
    if (committed !== undefined)
    {
        if (flag) log(`!! seats route: settings.json sets ${SKILLS_KEY}=${committed} for everyone - change it there`);
        if (run !== undefined && run !== local) return { skills: onRoute(run), skillsFrom: SKILLS_FROM.env };
        if (run !== undefined && run !== committed)
        {
            log(`routes: ${SKILLS_KEY}=${run} comes from settings.local.json - personal, so this ${scope}-scope run follows settings.json (${committed}${onRoute(committed) ? ' - the plugin route' : ' - the copy route'})`);
        }
        return { skills: onRoute(committed), skillsFrom: SKILLS_FROM.shared };
    }
    if (local !== undefined && ledgerEnv && ledgerEnv[SKILLS_KEY] === valueHash(local)) return { skills: onRoute(local), skillsFrom: SKILLS_FROM.ledgered };
    if (scope !== 'local' && run !== undefined && run === local)
    {
        log(`routes: ${SKILLS_KEY}=${run} comes from settings.local.json - personal, so this ${scope}-scope run follows settings.json (unset - the plugin route)`);
        return { skills: true, skillsFrom: SKILLS_FROM.env };
    }
    return { skills: onRoute(run), skillsFrom: SKILLS_FROM.env };
}

export function committedRoutes({ env = {}, shared = {}, personal = {}, scope, ledgerEnv = null, flag = '', log = () => {} }: { env?: EnvMap, shared?: EnvMap, personal?: EnvMap, scope?: string | undefined, ledgerEnv?: LedgerEnv | null | undefined, flag?: string, log?: Logger }): { hooks: boolean, skills: boolean, skillsFrom: string }
{
    const hooks = pluginRoutes(env).hooks;
    const routes = { hooks };
    if (scope !== 'local')
    {
        const run = envOf(env, 'HOOKS_VIA_PLUGIN');
        if (run !== undefined && run === envOf(personal || {}, 'HOOKS_VIA_PLUGIN'))
        {
            const committed = envOf(shared || {}, 'HOOKS_VIA_PLUGIN');
            if (committed !== run)
            {
                routes.hooks = onRoute(committed);
                log(`routes: ALFRED_CODE_HOOKS_VIA_PLUGIN=${run} comes from settings.local.json - personal, so this ${scope}-scope run follows settings.json (${committed === undefined ? 'unset' : committed}${routes.hooks ? ' - the plugin route' : ' - the copy route'})`);
            }
        }
    }
    return { ...routes, ...skillsRoute({ env, shared, personal, scope, ledgerEnv, flag, log }) };
}

// The same routes read from a project's own `.claude/` - settings.json is the shared env, settings.local.json
// the personal one (an unreadable file reads as empty). N6: the installer, setup's derivation
// (derive-state.js) and update's new-item classification (update-preflight.js) all read them here.
// `ledgerEnv` is the stamp's `managed-env` map for settings.local.json (`ledgerEnvOf`), `flag` the run's `--seats-route`.
function envBlockOf(claudeDir: string, name: string): EnvMap
{
    try { const e = parseJson(fs.readFileSync(path.join(claudeDir, name), 'utf8')).env; return e && typeof e === 'object' && !Array.isArray(e) ? e : {}; }
    catch { return {}; }
}

export function committedRoutesAt({ env = {}, claudeDir, scope = 'project', ledgerEnv = null, flag = '', log = () => {} }: { env?: EnvMap, claudeDir: string, scope?: string, ledgerEnv?: LedgerEnv | null | undefined, flag?: string, log?: Logger }): { hooks: boolean, skills: boolean, skillsFrom: string }
{
    return committedRoutes({ env, shared: envBlockOf(claudeDir, 'settings.json'), personal: envBlockOf(claudeDir, 'settings.local.json'), scope, ledgerEnv, flag, log });
}

// Whether the shared settings.json holds the skills route key - the team's committed choice, which closes the switch.
// Local scope has no shared file.
export function sharedSkillsKeyAt({ claudeDir, scope }: { claudeDir: string, scope?: string | undefined }): boolean
{
    return scope !== 'local' && envOf(envBlockOf(claudeDir, 'settings.json'), SKILLS_SUFFIX) !== undefined;
}

// What `--print-plan` tells configure about the seats-route ask: put it (`open`), skip it because settings.json decides
// (`shared`), because settings.local.json cannot be written (`local` - the key's home), or because a workspace's top and
// members share one route (`workspace`). A workspace comes first, the same order the flag's refusals take.
const SEATS_SWITCH = Object.freeze({ open: 'open', shared: 'shared', local: 'local', workspace: 'workspace' });
export function seatsSwitch({ inWorkspace, sharedKey, localUnusable = '' }: { inWorkspace?: unknown, sharedKey?: unknown, localUnusable?: unknown }): string
{
    if (inWorkspace) return SEATS_SWITCH.workspace;
    if (sharedKey) return SEATS_SWITCH.shared;
    return localUnusable ? SEATS_SWITCH.local : SEATS_SWITCH.open;
}

// The stamp's `managed-env` rows for settings.local.json, null where the stamp or its ledger is absent.
export function ledgerEnvOf(stampFile: string | null | undefined): LedgerEnv | null
{
    const ledger = stampFile ? readLedger(stampFile) : null;
    return ledger && ledger.env ? ledger.env['settings.local.json'] || {} : null;
}

// `claude plugin list --json` -> one row per plugin NAME. A row carrying a projectPath belongs to
// that project and is dropped unless it is this one; where both exist, THIS project's row wins over
// the account-level one. Anything unparseable is an empty listing, never a crash: the callers all
// treat 'the listing cannot say' as a real answer. `marketplace` keeps only that marketplace's rows,
// BEFORE the per-name pick: the official marketplace ships plugins named like stack entries
// (`serena`, `sentry`, `playwright`), and a name-only read took theirs for ours. `byMarketplace`
// keeps one row per name@marketplace instead, for a pass whose specs come from several, read through
// `fieldOf` with the full spec. `everyScope` keeps one per name@marketplace@scope: the same plugin at
// the account and in this project is two installs, and a migration moves only its own scope's.
// A Windows drive path is compared case-blind: the file system is, and the listing's projectPath can
// spell the drive or a folder unlike git's root (`c:\WINDOWS` against `C:\Windows`) - a case-exact
// compare dropped this project's rows, and uninstall then left them behind without a word. Any other path keeps its
// case: Task 5's probe (Claude Code 2.1.322, darwin) saw the CLI miss a project row stored as <dir>/PROJ from <dir>/Proj,
// so a fold here would read a row the CLI cannot act on as this project's. Never realpathSync.native, which returns the
// disk's case on macOS. awareness-state.js carries a copy (it ships without the installer); path-key.test.mts holds both.
// listing-key: a drive-letter path case-folded, any other path its real path with its case kept - the plugin listing's own compare (bug 5 of the complexity audit, Task 5's probe).
export function projectKey(p: unknown, platform: string = process.platform): string
{
    const s = String(p);
    const real = (native: boolean): string | null => { try { return native ? fs.realpathSync.native(s) : fs.realpathSync(s); } catch { return null; } };
    if (/^[A-Za-z]:[\\/]/.test(s)) return path.win32.resolve(platform === 'win32' ? real(true) || real(false) || s : s).replace(/\\/g, '/').toLowerCase();
    return (real(false) || path.resolve(s)).split(path.sep).join('/');
}

// The install scopes `claude plugin list --json` reports, narrowest first: a plugin at several loads its
// narrowest row here (enabledPlugins precedence - local over project over user). `managed` is the admin's:
// `claude plugin update --scope managed` is the only call it takes. A row naming no scope ranks last.
export const SCOPES = ['local', 'project', 'user', 'managed'];
const MANAGED = 'managed';
export const isManaged = (scope: unknown): boolean => scope === MANAGED;
export const scopeRank = (scope: string | undefined): number => { const at = scope === undefined ? -1 : SCOPES.indexOf(scope); return at < 0 ? SCOPES.length : at; };

// Where THIS run switches off a row it does not want here: the row's own scope when it is the run's, or the
// run's settings scope when the row is BROADER - `claude plugin disable --scope <narrower>` over a broader row
// writes an override Claude Code honours for this scope alone, every other project keeping the plugin (the
// CLI reference's 'plugin enable', measured as I2 on 2.1.282). '' when the run cannot reach it: a managed row
// (the admin's), or one narrower than the run (a local row under a project run outranks anything it writes).
// A user-scope run switches its own rows at user scope; `standDownScope` keeps its copy-route stand-down here.
export function overrideScope(rowScope: string | undefined, runScope: string): string
{
    if (!rowScope || rowScope === runScope) return runScope;
    if (isManaged(rowScope) || scopeRank(rowScope) < scopeRank(runScope)) return '';
    return runScope;
}

// What the run says about a row it leaves alone, with the command that reaches it - never `--scope managed`,
// which the CLI refuses for everything but update.
export const leftAt = (spec: string, scope: string | undefined, verb: string = 'uninstall'): string => (isManaged(scope)
    ? `${spec} is installed at managed scope - your organization's managed settings own it; only an admin removes or switches it`
    : `claude plugin ${verb} ${spec} --scope ${scope}`);

export function parsePluginList(json: unknown, projectRoot: string | null | undefined, { marketplace, byMarketplace = false, everyScope = false }: { marketplace?: string | undefined, byMarketplace?: boolean, everyScope?: boolean } = {}): ListedRow[]
{
    let data;
    try { data = typeof json === 'string' ? JSON.parse(json) : json; }
    catch { return []; }
    const rows = Array.isArray(data) ? data : (data && Array.isArray(data.installed) ? data.installed : []);
    const here = projectKey(projectRoot || '.');
    const best = new Map();
    for (const row of rows)
    {
        if (!row || typeof row !== 'object') continue;
        const [name, market = ''] = String(row.id ?? '').split('@');
        if (!name) continue;
        if (marketplace && market !== marketplace) continue;
        const pp = row.projectPath;
        if (pp && projectKey(String(pp)) !== here) continue;
        // The narrowest scope first (local, project, user, managed); a row naming no scope by its projectPath.
        const rank = SCOPES.includes(row.scope) ? scopeRank(row.scope) : (pp ? 1 : 2);
        const key = everyScope ? `${name}@${market}@${row.scope ?? ''}` : byMarketplace ? `${name}@${market}` : name;
        const prev = best.get(key);
        if (prev && prev.rank <= rank) continue;
        best.set(key, {
            rank, name, marketplace: market,
            version: String(row.version ?? '?'),
            scope: String(row.scope ?? ''),
            enabled: row.enabled !== false,
        });
    }
    return [...best.values()].map(({ rank, ...row }) => row);
}

// `name` alone, or a full `name@marketplace` spec - which never matches another marketplace's row of
// the same name (the official `serena`, `sentry`, `playwright`). A row that names no marketplace
// matches either way.
export const fieldOf = <K extends keyof PluginRow>(listing: PluginRow[] | null | undefined, name: string, key: K): PluginRow[K] | undefined =>
{
    const [bare, market] = String(name).split('@');
    const row = (listing || []).find((r) => r.name === bare && (!market || !r.marketplace || r.marketplace === market));
    return row ? row[key] : undefined;
};

export const bareName = (spec: unknown): string => (String(spec).split('@')[0] as string);

// The rows of `spec` that count as installed, from a listing read with `everyScope`.
const rowsOf = (rows: PluginRow[] | null | undefined, spec: string): PluginRow[] =>
{
    const [bare, market] = String(spec).split('@');
    return (rows || []).filter((r) => r.name === bare && (!market || !r.marketplace || r.marketplace === market) && r.version);
};

// Every scope `spec` is installed at, narrowest first, from rows read with `everyScope` - the scopes an update
// refreshes. A row naming no scope stands for the run's (`fallback`).
export function scopesOf(rows: PluginRow[] | null | undefined, spec: string, fallback: string = ''): string[]
{
    const at = rowsOf(rows, spec).map((r) => r.scope || fallback).filter(Boolean);
    return [...new Set(at)].sort((a, b) => scopeRank(a) - scopeRank(b));
}

// A plugin the admin installed (a managed row) is not installed again beside it: managed settings
// enable or block it everywhere, so a second row would change nothing but the version it loads.
export const adminOwned = (rows: PluginRow[] | null | undefined, spec: string): boolean => scopesOf(rows, spec).some(isManaged);
// The broader row that serves this project - the NARROWEST of `project` and `user`, and only while the plugin is on
// here: by the settings files' word where one names it (effectiveOn - a narrower file's off outranks a broader row,
// and the listing's flag can read a running row off, S22), else by that row's own flag. Never a user row reached past
// a project row that is off (the review of 2026-11-12). '' for none.
function broaderOn(rows: PluginRow[] | null | undefined, spec: string, isOn: IsOn = () => undefined): string | undefined
{
    const row = rowsOf(rows, spec).filter((r) => r.scope === 'project' || r.scope === 'user')
        .sort((x, y) => scopeRank(x.scope) - scopeRank(y.scope))[0];
    if (!row) return '';
    const said = effectiveOn(isOn, spec);
    return (said === undefined ? row.enabled !== false : said) ? row.scope : '';
}
// A LOCAL run does not double a required plugin a broader scope already serves (the owner's report of 2026-11-11:
// every workspace and child set up at local scope listed the core twice, once at user scope and once at local). A
// local row is this checkout's alone, so beside a row that is on it adds only a second copy to keep current. ''
// where the run installs as before: any other run scope (a project-scope row is what a team commits, and the
// account's row does not stand in for it), a plugin that is off here, a local row already here, an optional item
// (scopeFor places it) - and a managed row never reaches this (adminOwned).
export const servedBroader = (rows: PluginRow[] | null | undefined, spec: string, scope: string | undefined, isOn: IsOn): string | undefined => (scope !== 'local' || scopedItem(spec) || rowsOf(rows, spec).some((r) => r.scope === 'local')
    ? '' : broaderOn(rows, spec, isOn));
// The same doubling on an install made before that rule: on a local run, a local row that is on beside a broader one
// that serves. Said with the one command that drops the extra row, never run - an uninstall is the user's (scope
// rule 6). A local row that is off is what keeps the plugin off here, and at another run scope it may be the user's
// own pin: neither is named.
export function doubledLine(rows: PluginRow[] | null | undefined, spec: string, scope: string | undefined, isOn: IsOn): string
{
    const here = rowsOf(rows, spec).find((r) => r.scope === 'local');
    if (scope !== 'local' || scopedItem(spec) || !here || here.enabled === false) return '';
    const broad = broaderOn(rows, spec, isOn);
    return broad ? `  !! plugin ${spec} is installed at local scope and at ${broad} scope - the ${broad} one already serves this project; to drop the extra row: ${leftAt(spec, 'local')}` : '';
}

// A stack row already at the snapshot's own release needs no `plugin update`: the source step (the protocol's
// resolve, or refreshStackSource) updated every stack entry before the run read its snapshot, the snapshot IS the
// newest entry, and every marketplace entry ships at the one release version. Updating it again spawned the CLI
// once more per row for 'already at the latest version' (audit 2026-10-11, session 5e550052: six rows, on a machine
// where the resolve alone ran 240.8 s). `release` is `{ market, version }`; no version read skips nothing.
export function atRelease(rows: PluginRow[] | null | undefined, spec: string, scope: string | undefined, release: Release | null | undefined): boolean
{
    if (!release || !release.version || !release.market) return false;
    const [name, market] = String(spec).split('@');
    if (market !== release.market) return false;
    return (rows || []).some((r) => r.name === name && r.marketplace === market && r.scope === scope && r.version === release.version);
}

// Update `spec` at every scope it is installed at - the admin's managed row included, the one call
// that scope takes - except a scope whose stack row is at the snapshot's release already. Returns the scopes.
export function updateEvery(spec: string, at: string[], { cli, log = () => {}, quiet = true, rows = [], release = null }: { cli: Cli, log?: Logger, quiet?: boolean, rows?: PluginRow[], release?: Release | null }): string[]
{
    for (const scope of at)
    {
        if (atRelease(rows, spec, scope, release)) { log(`plugin current [${scope}]: ${spec} (already ${release?.version}, the snapshot's release)`); continue; }
        log(`plugin update [${scope}]: ${spec}`);
        cli(['plugin', 'update', spec, '--scope', scope, '-y'], quiet ? { quiet: true } : undefined);
    }
    return at;
}

// 2.2.0: an optional item's own scope, the user's choice (`--scope-of`): `user` is every project on the account,
// `project` this project at the run's own scope - `project` itself when the run is a user-scope one - and `local`
// this checkout alone. '' when the user made no choice for it. Never `managed`: no run installs there.
export function itemScope(spec: string, installScope: string, scopes: Record<string, string> | null | undefined = {}): string
{
    const chosen = (scopes || {})[bareName(spec)];
    if (chosen === 'user' || chosen === 'local') return chosen;
    if (chosen === 'project') return installScope === 'user' ? 'project' : installScope;
    return '';
}

// The optional items that carry a scope of their own (args.mts SCOPED_ITEMS): the LSP pair and claude-hud. The
// core follows the run.
export const scopedItem = (spec: string): boolean => SCOPED_ITEMS.includes(bareName(spec));

// Install scope for one plugin: where the LISTING says it lives (an existing install is kept where it is - only
// configure's choice moves it, `moveScoped`), else the user's choice for it, else the run's scope - an optional
// item on a user-scope run lands in this project, since 'global' is only ever chosen per item.
export function scopeFor(spec: string, installScope: string, listing: PluginRow[] | null | undefined, scopes: Record<string, string> | null | undefined = {}): string
{
    const known = fieldOf(listing, spec, 'scope');
    if (known) return known;
    return itemScope(spec, installScope, scopes) || (installScope === 'user' && scopedItem(spec) ? 'project' : installScope);
}

// 2.2.0: an optional item the user gave a scope (`--scope-of`) that is installed at ANOTHER scope moves there -
// installed at the chosen scope first, so a failed install leaves the old row serving, then the old row
// uninstalled. Leaving `user` takes the item from every other project on the account, said in one `!!` line with
// the command that puts it back; a project or local row is this project's alone. A row of another project never
// shows here (parsePluginList drops it). Returns the specs
// installed this run and the moves, so the passes after it read each at its new scope.
export function moveScoped({ plugins = [], rows = [], scope, scopes = {}, cli, log = () => {}, note = () => {} }: { plugins?: string[], rows?: PluginRow[], scope: string, scopes?: Record<string, string>, cli: Cli, log?: Logger, note?: Logger }): { spec: string, scope: string }[]
{
    const moved: { spec: string, scope: string }[] = [];
    for (const spec of plugins)
    {
        const target = itemScope(spec, scope, scopes);
        if (!target) continue;
        const [name, market] = String(spec).split('@');
        const mine = rows.filter((r) => r.name === name && r.marketplace === market && r.version);
        // What moves is the row this project loads (the narrowest), plus any row narrower than the target, which would
        // still outrank it here. A BROADER row at a third scope stays for the projects that use it - a move takes one
        // place, never every one (scope rule 3) - and a managed row is the admin's and never moves.
        const own = mine.filter((r): r is ScopedRow => Boolean(r.scope) && !isManaged(r.scope)).sort((a, b) => scopeRank(a.scope) - scopeRank(b.scope));
        const away = own.filter((r, i) => r.scope !== target && (i === 0 || scopeRank(r.scope) < scopeRank(target)));
        for (const r of own.filter((x) => x.scope !== target && !away.includes(x)))
            log(`  ${spec} is installed at ${r.scope} scope too - kept for the projects that use it: claude plugin uninstall ${spec} --scope ${r.scope}`);
        if (!away.length) continue;
        if (!mine.some((r) => r.scope === target))
        {
            if (!cli(['plugin', 'install', spec, '--scope', target, '-y'], { quiet: true, expect: 'reported' }))
            {
                note(`plugin move failed: ${spec} - it stays at ${away.map((r) => r.scope).join(', ')} scope; to move it: claude plugin install ${spec} --scope ${target}, then claude plugin uninstall ${spec} --scope ${away[0]?.scope}`);
                continue;
            }
        }
        for (const r of away)
        {
            if (!cli(['plugin', 'uninstall', spec, '--scope', r.scope, '-y'], { quiet: true, expect: 'reported' }))
            { note(`plugin uninstall failed: ${spec} at ${r.scope} scope - it stays there beside the ${target}-scope install; remove it by hand: claude plugin uninstall ${spec} --scope ${r.scope}`); continue; }
            log(r.scope === 'user'
                ? `  !! plugin moved [user -> ${target}]: ${spec} - every other project on this account loses it; to keep it there too: claude plugin install ${spec} --scope user`
                : `plugin moved [${r.scope} -> ${target}]: ${spec} (your choice of scope)`);
        }
        moved.push({ spec, scope: target });
    }
    return moved;
}

// Whether `spec` is on in THIS project by the settings files: the narrowest of local, project and user that
// names it decides (enabledPlugins precedence, code.claude.com/docs/en/plugins/loading), so a narrower scope's
// off over a broader row reads off. undefined when no file names it. Managed settings sit above all three and
// are not read here - a managed row says so itself.
export function effectiveOn(isOn: IsOn, spec: string): boolean | undefined
{
    for (const scope of ['local', 'project', 'user'])
    {
        const said = isOn(spec, scope);
        if (said !== undefined) return said;
    }
    return undefined;
}
