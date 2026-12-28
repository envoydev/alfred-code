// The checks over the core plugin and its manifest: the placement, the parked companions, the component lists, the server ban, the
// generated entry and what the CLI's own validator prints (checks 42, 44, 45, 47, 49, 51 and 53). Pure.
import { BRAND } from '../install/brand.mts';
import { CORE, LIBRARY } from '../plugin-placement.mts';
import type { Placement, StackManifest } from './types.mts';

// 44. Placement is COMPUTED from meta/recommendations.json + meta/stack-graph.json, so the
// generated entries are derivable - and a drift between what the rule computes and what is committed
// is exactly the failure this check and 45 exist to catch. Since 1.3.0 the rule has ONE plugin, the core; since
// 2.1.0 it carries no skill and since 2026-11-23 no seat: each is library, copied per pick - so a project pays exactly its per-item closure by construction and the old cost
// gate has nothing left to measure.
export function placementFindings(place: Placement, graph: { skills: Record<string, unknown>; agents: Record<string, unknown> }): string[]
{
    const out: string[] = [];
    if (Object.keys(place.plugins).length !== 1 || !place.plugins[CORE])
        out.push(`the placement ships plugins other than ${CORE} - every skill and every seat is library, copied per pick, and the core carries none.`);

    const core = place.plugins[CORE];
    if (core && ((core.agents || []).length || (core.skills || []).length))
        out.push(`the ${CORE} entry carries ${[...(core.skills || []).map((x) => `skill ${x}`), ...(core.agents || []).map((x) => `agent ${x}`)].join(', ')} - it carries no skill and no seat; each is library, copied per pick.`);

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
    for (const s of place.library.skills) note('skill:' + s, LIBRARY);
    for (const a of place.library.agents) note('agent:' + a, LIBRARY);
    for (const s of Object.keys(graph.skills)) if (!seen.has('skill:' + s)) out.push(`skill ${s} is in no plugin and not in the library - placement must be total.`);
    for (const a of Object.keys(graph.agents)) if (!seen.has('agent:' + a)) out.push(`agent ${a} is in no plugin and not in the library - placement must be total.`);
    return out;
}

// 51. The core declares no dependencies (a missing one disables it at load), so the installer puts
// its cross-marketplace companion beside it on every run - the seed from CORE_DEP_PLUGINS in
// install/plugins-install-constants.mts, empty since 2.2.0. It has to agree with the manifest: a core dependency is a plugin
// row PARKED (`active: false`) rather than picked - the seed's list and the manifest's parked rows
// have to name the same plugins, or a companion the seed installs is invisible to the catalog (a
// stamp / `--installed-only` derivation would not know it shipped), or the manifest parks a plugin
// the seed never installs (a row parked for no reason a fresh install can act on).
export function coreDependencyFindings(rows: StackManifest['plugins'], companions: readonly string[]): string[]
{
    if (!Array.isArray(rows) || !rows.length) return ['meta/stack-manifest.json has no plugins[] - the core would silently lose its cross-marketplace companion.'];
    const out: string[] = [];
    const want = companions.map((id) => id.split('@')[0]).sort();
    const parked = rows.filter((r) => r.active === false).map((r) => r.id.split('@')[0]).sort();
    if (want.join(',') !== parked.join(','))
        out.push(`CORE_DEP_PLUGINS is [${want.join(', ')}] in the seed but the manifest parks [${parked.join(', ') || 'nothing'}] as active:false - keep them in sync.`);

    for (const name of want)
        if (!rows.some((r) => r.id.split('@')[0] === name))
            out.push(`CORE_DEP_PLUGINS names '${name}', which has no row in meta/stack-manifest.json plugins - the seed depends on a plugin the manifest never lists.`);

    return out;
}

// 42. A plugin manifest that ENUMERATES a component directory owns two lists that must say the same
// thing. Claude Code loads exactly what the array names, so a file added to `commands/` and not to
// the array ships DEAD - it is in the package, downloaded by every install, and invisible to the
// user - while an array row whose file is gone fails the plugin's load. Neither is visible from
// either list alone, and the package has no test that would notice. A field the manifest leaves out
// is the default directory scan and has nothing to reconcile, so it is skipped rather than flagged.
// COMMANDS are the exception (2026-11-12): the manifest lists the FOLDER, which Claude Code scans a sub-folder deep,
// so no list can fall behind - and a listed file would drop its folder segment from the typed name.
export function lintPluginComponents(manifest: Record<string, unknown>, listings: Record<string, string[]>): string[]
{
    const findings: string[] = [];
    const norm = (v: unknown): string => String(v).replace(/^\.\//, '').replace(/\\/g, '/');
    for (const [field, actual] of Object.entries(listings))
    {
        const listed = manifest[field];
        if (!Array.isArray(listed)) continue;
        if (field === 'commands')
        {
            if (listed.length !== 1 || norm(listed[0]) !== 'commands/')
                findings.push("setup-plugin/.claude-plugin/plugin.json `commands` lists files, not the folder - it must be exactly ['./commands/'], so every command file ships and a sub-folder stays a segment of its name");
            continue;
        }
        const declared = new Set(listed.map(norm));
        const onDisk = new Set(actual.map(f => `${field}/${f}`));
        for (const d of [...declared].sort())
        {
            if (!onDisk.has(d)) findings.push(`setup-plugin/.claude-plugin/plugin.json \`${field}\` names '${d}', which is not on disk - the plugin fails to load`);
        }

        for (const a of [...onDisk].sort())
        {
            if (!declared.has(a)) findings.push(`setup-plugin/${a} is not in plugin.json's \`${field}\` array - an enumerated field is the WHOLE list, so this file ships dead in every install`);
        }
    }

    return findings;
}

// 53. The stack ships NO MCP server (2026-10-24, the user's ruling - the record of what it shipped is
// stack/mcp/shipped-mcps.json): the plugin manifest declares no `mcpServers`, and the manifest's `mcps` list is
// empty, every name it held in `retired.mcps`, so an update prunes what an older release installed.
export function mcpEntryFindings(core: { name?: unknown; mcpServers?: unknown }, servers: StackManifest['mcps']): string[]
{
    const out: string[] = [];
    if (core.mcpServers)
        out.push(`the \`${core.name}\` plugin manifest declares mcpServers - the stack ships no MCP server; run \`npm run plugin-manifest\`, which writes none.`);
    for (const row of servers || [])
        out.push(`meta/stack-manifest.json lists MCP '${row.name}' - the stack ships no MCP server; move it to retired.mcps.`);
    return out;
}

// 49. The root plugin.json is GENERATED - the placement decides what the core ships - so a hand-edited path list,
// description or hook is drift. The catalog left this repo on 2026-11-14 (BRAND.catalog serves the `envoydev`
// marketplace and lists the core from here by its GitHub source), so a marketplace.json back at the root is a finding:
// Claude Code would read this repo as a second catalog and `--plugin-dir .` would see two manifests. `catalogAtRoot` says whether one is there.
export function manifestEntryFindings(live: Record<string, unknown> | undefined, wanted: unknown, catalogAtRoot: boolean): string[]
{
    const findings: string[] = [];
    if (JSON.stringify(live) !== JSON.stringify(wanted))
        findings.push('.claude-plugin/plugin.json does not match the generated core entry - run `npm run plugin-manifest`; it is generated, never hand-edited');
    if (live && Object.prototype.hasOwnProperty.call(live, 'renames'))
        findings.push('.claude-plugin/plugin.json carries a `renames` key - a rename strands an install with no hooks and no skills (docs/plugin-cli-evidence.md S11, S16); update migrates a renamed id instead');
    if (catalogAtRoot)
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
        if (m) out.push(`\`claude plugin validate\` warns on the plugin manifest: ${m[1]}`);
    }
    return out;
}
