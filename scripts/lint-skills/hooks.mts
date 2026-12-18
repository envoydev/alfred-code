// The plugin, hook, marketplace and environment checks: placement, reserved root names, core dependencies, entries and the env catalog.
import fs from 'fs';
import path from 'path';
import * as buildMod from '../build-marketplace.mts';
import { BRAND } from '../install/brand.mts';
import { CORE_DEP_PLUGINS } from '../install/plugins-command.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import * as placeMod from '../plugin-placement.mts';
import { scopedFor } from '../scope-agent-preloads.mts';
import { type Placement, type EnvCatalog, type EnvMigrations, ROOT } from './constants.mts';
import { errorMessage, isObject, readStackManifest } from './checks-1.mts';

// ---------------------------------------------------------------------------------------------
// 44 + 45. Placement is COMPUTED from meta/recommendations.json + meta/stack-graph.json, so the
// generated entries are derivable - and a drift between what the rule computes and what is committed
// is exactly the failure this pair exists to catch. Since 1.3.0 the rule has ONE plugin, the core; since
// 2.1.0 it carries every seat and no skill, every skill is library, copied per pick, and a seat nobody
// picked is denied - so a project pays exactly its per-item closure by construction and the old cost
// gate has nothing left to measure.
export function lintPluginPlacement(placeIn?: Placement): string[]
{
    const out: string[] = [];
    let place = placeIn;
    if (!place)
    {
        try { place = placeMod.placement(); }
        catch (err) { return [`plugin placement could not run: ${errorMessage(err)}`]; }
    }

    if (Object.keys(place.plugins).length !== 1 || !place.plugins[placeMod.CORE])
        out.push(`the placement ships plugins other than ${placeMod.CORE} - every skill and every seat is library, copied per pick, and the core carries none.`);

    const core = place.plugins[placeMod.CORE];
    if (core && ((core.agents || []).length || (core.skills || []).length))
        out.push(`the ${placeMod.CORE} entry carries ${[...(core.skills || []).map((x) => `skill ${x}`), ...(core.agents || []).map((x) => `agent ${x}`)].join(', ')} - it carries no skill and no seat; each is library, copied per pick.`);

    const seen = new Map<string, string>();
    const note = (key: string, where: string): void =>
    {
        if (seen.has(key)) out.push(`${key} has two homes: ${seen.get(key)} and ${where} - placement puts every item in exactly one.`);
        else seen.set(key, where);
    };
    for (const [name, plug] of Object.entries(place.plugins))
    {
        for (const s of plug.skills) note('skill:' + s, name);
        for (const a of plug.agents) note('agent:' + a, name);
    }
    for (const s of place.library.skills) note('skill:' + s, placeMod.LIBRARY);
    for (const a of place.library.agents) note('agent:' + a, placeMod.LIBRARY);
    const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta/stack-graph.json'), 'utf8'));
    for (const s of Object.keys(graph.skills)) if (!seen.has('skill:' + s)) out.push(`skill ${s} is in no plugin and not in the library - placement must be total.`);
    for (const a of Object.keys(graph.agents)) if (!seen.has('agent:' + a)) out.push(`agent ${a} is in no plugin and not in the library - placement must be total.`);

    try
    {
        const wanted = buildMod.serialize(buildMod.buildEntries({ placement: place }));
        const have = fs.existsSync(buildMod.ENTRIES_FILE) ? fs.readFileSync(buildMod.ENTRIES_FILE, 'utf8') : null;
        if (have !== wanted) out.push('meta/plugin-entries.json is STALE - run `npm run plugin-manifest`; it is generated, never hand-edited.');
    }
    catch (err) { out.push(`the plugin entries could not be generated: ${errorMessage(err)}`); }

    return out;
}

// 46. Every marketplace entry that shares this repo as its `source` also gets whatever sits at the
// ROOT under a component name, whatever that entry lists - measured in spike S9, assert (c): a root
// `agents/` loaded once PER ENTRY, a root `.mcp.json` and `hooks/hooks.json` loaded once and were
// attributed to a different entry each. An explicit path list does NOT suppress it. So these names
// are reserved at the repo root. `.mcp.json` is the one exception: this repo is itself a consuming
// project, so a machine-local one is expected - but it must stay UNTRACKED, or every install from a
// local-path marketplace registers this repo's own servers into the consuming project.
// M21: the reference's standard layout also auto-loads `bin/` (on every entry's Bash PATH), `output-styles/`,
// `workflows/`, `themes/` and a root SKILL.md (a single-skill plugin) - code.claude.com/docs/en/plugins-reference.
export const RESERVED_ROOT_NAMES = ['skills', 'commands', 'agents', 'hooks', 'monitors', 'settings.json', '.lsp.json', 'bin', 'output-styles', 'workflows', 'themes', 'SKILL.md'];
export function lintRepoRootReserved(root?: string): string[]
{
    const base = root || ROOT;
    const out: string[] = [];
    for (const name of RESERVED_ROOT_NAMES)
    {
        const full = path.join(base, name);
        if (!fs.existsSync(full)) continue;
        if (name === 'hooks' && !fs.existsSync(path.join(full, 'hooks.json'))) continue;
        out.push(`the repo root carries \`${name}\`, which every marketplace entry sharing \`source: "./"\` auto-discovers whatever the entry lists (spike S9c) - move it under stack/ or setup-plugin/.`);
    }
    const mcp = path.join(base, '.mcp.json');
    if (fs.existsSync(mcp) && isTracked(base, '.mcp.json'))
        out.push('the repo root carries a TRACKED `.mcp.json` - every marketplace entry sharing the root would register its servers into the consuming project (spike S9c). This repo\'s own .mcp.json stays machine-local and gitignored.');
    return out;
}

function isTracked(base: string, rel: string): boolean
{
    try
    {
        rt.execCommand('git', ['-C', base, 'ls-files', '--error-unmatch', rel], { stdio: 'ignore' });
        return true;
    }
    catch { return false; }
}

// 51. The core declares no dependencies (a missing one disables it at load), so the installer puts
// its cross-marketplace companion beside it on every run - the seed from CORE_DEP_PLUGINS in
// install/plugins-command.mts. Until Phase 7b this also had to agree with each twin's own copy of that list;
// the twins are gone, so the remaining agreement is with the manifest: a core dependency is a plugin
// row PARKED (`active: false`) rather than picked - the seed's list and the manifest's parked rows
// have to name the same plugins, or a companion the seed installs is invisible to the catalog (a
// stamp / `--installed-only` derivation would not know it shipped), or the manifest parks a plugin
// the seed never installs (a row parked for no reason a fresh install can act on).
export function lintCoreDependencies(manifestFile?: string, seedList?: string[]): string[]
{
    const out: string[] = [];
    let rows;
    try { rows = readStackManifest(manifestFile).plugins; }
    catch (err) { return [`meta/stack-manifest.json plugins[] could not be read: ${errorMessage(err)}`]; }
    if (!Array.isArray(rows) || !rows.length) return ['meta/stack-manifest.json has no plugins[] - the core would silently lose its cross-marketplace companion.'];

    // Empty since 2.2.0: claude-hud became an optional pick (the user's ruling of 2026-10-06), so both lists are empty.
    const want = (seedList || CORE_DEP_PLUGINS).map((n) => n.split('@')[0]).sort();

    const parked = rows.filter((r) => r.active === false).map((r) => r.id.split('@')[0]).sort();
    if (want.join(',') !== parked.join(','))
        out.push(`CORE_DEP_PLUGINS is [${want.join(', ')}] in the seed but the manifest parks [${parked.join(', ') || 'nothing'}] as active:false - keep them in sync.`);

    for (const name of want)
        if (!rows.some((r) => r.id.split('@')[0] === name))
            out.push(`CORE_DEP_PLUGINS names '${name}', which has no row in meta/stack-manifest.json plugins - the seed depends on a plugin the manifest never lists.`);

    return out;
}

// 52. Spike S4 proved a plugin `bin/` entry lands on PATH on macOS and recorded Windows as NOT RUN:
// Windows has no shebang handling, and whether Claude Code shims a `bin/` entry there is unknown.
// The plan's own condition is that until that check runs, no shipped code path may depend on one.
// This enforces it, at the repo root (every shared-source entry auto-discovers it, spike S9c) and
// in the two trees the entries ship from. Running the Windows check is what lifts this.
export function lintNoPluginBin(root?: string): string[]
{
    const base = root || ROOT;
    const out: string[] = [];
    for (const rel of ['bin', path.join('stack', 'bin'), path.join('setup-plugin', 'bin')])
    {
        if (!fs.existsSync(path.join(base, rel))) continue;
        out.push(`\`${rel}\` exists - a plugin \`bin/\` entry is unproven on Windows (spike S4 NOT RUN), so nothing shipped may depend on one. Run the Windows check before adding it.`);
    }
    try
    {
        const e = JSON.parse(fs.readFileSync(path.join(base, '.claude-plugin', 'plugin.json'), 'utf8'));
        for (const key of ['commands', 'skills', 'agents', 'hooks', 'mcpServers'])
            for (const v of [].concat(e[key] || []))
                if (typeof v === 'string' && /(^|\/)bin(\/|$)/.test(v))
                    out.push(`the plugin manifest lists \`${v}\` under ${key}, which reaches a bin/ path - unproven on Windows (spike S4).`);
    }
    catch { /* the schema check owns an unreadable manifest */ }
    return out;
}

// 53. The stack ships NO MCP server (2026-10-24, the user's ruling - the record of what it shipped is
// stack/mcp/shipped-mcps.json): the plugin manifest declares no `mcpServers`, and the manifest's `mcps` list is
// empty, every name it held in `retired.mcps`, so an update prunes what an older release installed.
export function lintMcpEntries(): string[]
{
    const out: string[] = [];
    let core;
    try { core = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/plugin.json'), 'utf8')); }
    catch (err) { return [`.claude-plugin/plugin.json could not be read: ${errorMessage(err)}`]; }
    if (core && core.mcpServers)
        out.push(`the \`${core.name}\` plugin manifest declares mcpServers - the stack ships no MCP server; run \`npm run plugin-manifest\`, which writes none.`);
    const manifest = readStackManifest();
    for (const row of manifest.mcps || [])
        out.push(`meta/stack-manifest.json lists MCP '${(row && row.name) || row}' - the stack ships no MCP server; move it to retired.mcps.`);
    return out;
}

// 50. A preload's spelling is computed from the placement (2.1.0: every house skill is a project copy,
// so every house cite is bare - spike S6 measured a plugin seat's bare preload load the project copy),
// and a manual-only skill is never preloadable. This only checks that the files agree with it.
export function lintAgentPreloads(): string[]
{
    let rows: ReturnType<typeof scopedFor>;
    try { rows = scopedFor(); }
    catch (err) { return [`the agent preloads could not be checked: ${errorMessage(err)}`]; }
    const findings: string[] = [];
    for (const r of rows)
    {
        if (r.problem) { findings.push(`agent preload: ${r.file} - ${r.problem}`); continue; }
        if (r.block !== r.wanted)
            findings.push(`agent preload: ${r.file} is not scoped to the placement - run \`npm run scope-preloads\``);
    }
    return findings;
}

// 49. The root plugin.json is GENERATED - the placement decides what the core ships - so a hand-edited path list,
// description or hook is drift. The catalog left this repo on 2026-11-14 (BRAND.catalog serves the `envoydev`
// marketplace and lists the core from here by its GitHub source), so a marketplace.json back at the root is a finding:
// Claude Code would read this repo as a second catalog and `--plugin-dir .` would see two manifests. `liveIn` is a parsed
// plugin manifest for a test; the lint reads the committed file.
export function lintMarketplaceEntries(liveIn?: Record<string, unknown>, root?: string): string[]
{
    const base = root || ROOT;
    const findings: string[] = [];
    let live = liveIn;
    let wanted;
    try
    {
        if (!live) live = JSON.parse(fs.readFileSync(path.join(base, '.claude-plugin/plugin.json'), 'utf8'));
        wanted = buildMod.buildEntries().find((e) => e.name === placeMod.CORE);
    }
    catch (err)
    {
        return [`the plugin manifest could not be checked: ${errorMessage(err)}`];
    }
    if (JSON.stringify(live) !== JSON.stringify(wanted))
        findings.push('.claude-plugin/plugin.json does not match the generated core entry - run `npm run plugin-manifest`; it is generated, never hand-edited');
    if (live && Object.prototype.hasOwnProperty.call(live, 'renames'))
        findings.push('.claude-plugin/plugin.json carries a `renames` key - a rename strands an install with no hooks and no skills (docs/plugin-cli-evidence.md S11, S16); update migrates a renamed id instead');
    if (fs.existsSync(path.join(base, '.claude-plugin', 'marketplace.json')))
        findings.push(`.claude-plugin/marketplace.json is back at the root - the catalog lives in ${BRAND.catalog}; list a plugin there, never here`);
    return findings;
}

// 47. The plugin manifest has to pass the CLI's own check. The CLI is not present everywhere (a CI image, a fresh
// clone), and a missing tool is reported as NOT RUN rather than laundered into a pass - the rule the stack applies to
// every other probe. Every warning of the manifest's own section counts, the one on a root CLAUDE.md included: this
// repo's own instruction file is AGENTS.md (2026-11-15), which the validator says nothing about, and a CLAUDE.md beside
// it would stop Claude Code reading AGENTS.md. The plugin-directory section below it (an icon, OS metadata files on
// disk) does not change the result and is not read. Claude Code 2.1.327 also prints a 'Provides:' block above it, one
// `\u276f` row per component the plugin ships (119 here) - a listing, never a warning, so the block is skipped: it opens
// at the `Provides:` line and closes at the first line that is neither blank nor a `\u276f` row, and a `\u276f` line
// anywhere else still counts.
const VALIDATE_ACCEPTED: RegExp[] = [];
export function validateFindings(text: unknown): string[]
{
    const out: string[] = [];
    const own = (String(text).split(/\n\s*Plugin directory checks/)[0] ?? '');
    let listing = false;
    for (const line of own.split(/\r?\n/))
    {
        if (/^\s*Provides:\s*$/.test(line)) { listing = true; continue; }
        const m = /^\s*\u276f\s+(.*)$/.exec(line);
        if (listing)
        {
            if (m || !line.trim()) continue;
            listing = false;
        }
        if (m && !VALIDATE_ACCEPTED.some((re) => re.test(m[1] ?? ''))) out.push(`\`claude plugin validate\` warns on the plugin manifest: ${m[1]}`);
    }
    return out;
}
export function lintMarketplaceSchema(): string[]
{
    const out: string[] = [];
    try { rt.execCommand('claude', ['--version'], { stdio: 'ignore' }); }
    catch
    {
        console.log('lint-skills: the claude CLI is absent - `claude plugin validate` NOT RUN.');
        return out;
    }
    let text = '';
    try { text = String(rt.execCommand('claude', ['plugin', 'validate', ROOT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || ''); }
    catch (err)
    {
        const failure: Record<string, unknown> = isObject(err) ? err : {};
        const said = (String(failure['stdout'] || '') + String(failure['stderr'] || '')).trim().split('\n').filter(Boolean).slice(-4).join(' | ');
        return [`\`claude plugin validate\` failed on .claude-plugin/plugin.json: ${said}`];
    }
    return validateFindings(text);
}

// The environment catalog (meta/environment.json) is the ONE list the three guided commands read
// for the settings.json `env` block - and the Node seed (scripts/install/settings.mts) is what
// actually seeds it. Unlike the frozen twins, settings.mts seeds most rows GENERICALLY, looping over
// this very catalog (applyEnv's absent-only pass) - so there is nothing to compare there, that
// direction is true by construction. The four rows it names LITERALLY - the two `written: true` keys
// it sets outside that loop, and the two DECISIONS (docs versioning, hooks-off) it special-cases by
// name - are the ones a rename can desync, so those are checked against the seed's own source text.
export function lintEnvironmentCatalog(catalog: EnvCatalog, seedSrc: string, migrations?: EnvMigrations | null, commandSrc?: Record<string, string>): string[]
{
    const out: string[] = [];
    // The three guided commands must READ the catalog, not a list typed into their prose - that is
    // the whole point of having one: a variable a release adds is asked about, shown and reconciled
    // without touching three command files.
    for (const [name, src] of Object.entries(commandSrc || {}))
    {
        if (!src.includes('meta/environment.json'))
        {
            out.push(`${name} does not read meta/environment.json - its environment step would go stale the next time a variable is added`);
        }
    }
    const rows = Array.isArray(catalog.env) ? catalog.env : null;
    if (!rows)
    {
        return ['environment.json has no `env` array - the guided commands would read an empty environment layer'];
    }

    const namedInSeed = new Set([...seedSrc.matchAll(/ALFRED_CODE_[A-Z0-9_]+/g)].map((m) => m[0]));
    const keys = new Set();
    for (const row of rows)
    {
        if (!row.key) { out.push('environment.json has a row with no `key`'); continue; }
        if (keys.has(row.key)) { out.push(`environment.json lists ${row.key} twice`); }
        keys.add(row.key);
        if (typeof row.default !== 'string') { out.push(`environment.json ${row.key} has no string \`default\` - the seed value and the walk's shown default come from it`); }
        if (!row.what) { out.push(`environment.json ${row.key} has no \`what\` - the walks print it, so a row without one cannot be asked about`); }
        if (Object.hasOwn(row, 'seed') && typeof row.seed !== 'boolean') { out.push(`environment.json ${row.key} has a \`seed\` that is not true or false - the installers skip a row only on \`seed: false\``); }
        // A row whose answer travels as its own installer flag (`flag`) is written by that flag, never by the seed.
        if (row.seed === false && row.ask && !row.flag) { out.push(`environment.json ${row.key} is never written (seed: false), so it cannot be asked - init would write the answer nowhere`); }
        if (row.written && !namedInSeed.has(row.key)) { out.push(`environment.json ${row.key} is marked written, but scripts/install/settings.mts never names it literally - the Node seed would never set it`); }
    }
    // The two DECISIONS are special-cased by literal key name, never fed through the generic loop -
    // both a catalog row and a mention in the seed's own source are required, or the special case
    // silently stops applying on one side.
    for (const key of ['ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_HOOKS_OFF'])
    {
        if (!keys.has(key)) { out.push(`scripts/install/settings.mts special-cases ${key}, which environment.json does not list`); }
        if (!namedInSeed.has(key)) { out.push(`${key} is a catalog row, but scripts/install/settings.mts does not name it - the special case moved or was removed`); }
    }
    // init's install phase asks the `ask: true` rows on its environment screen, and the tool caps a call at four
    // questions; a row with `asked_with` rides along with another row's question. The screen goes in calls of four, the
    // second from init-env-more.md (2026-10-27, ALFRED_CODE_MAXIMUM_RUN_AGENTS), so past eight a question has no call.
    const asked = rows.filter(r => r.ask && !r.asked_with).length;
    if (asked > 8) { out.push(`environment.json asks ${asked} questions on init's environment screen - init asks them in calls of four, at most two calls (8 rows); fold one row into another with asked_with, or stop asking it`); }
    // A rename in migrations.json must land on a key the catalog owns, or validate would offer to
    // migrate a value into a variable nothing reads.
    for (const m of (migrations && migrations.migrations) || [])
    {
        const r = m.rename_settings_env;
        if (!r) { continue; }
        if (!keys.has(r.to)) { out.push(`migrations.json '${m.id}' renames ${r.from} to ${r.to}, which environment.json does not list`); }
        const row = rows.find(x => x.key === r.to);
        if (row && row.renamed_from !== r.from) { out.push(`environment.json ${r.to} does not record renamed_from '${r.from}' - validate reads it to spot the old spelling on disk`); }
    }

    return out;
}
