// The checks over the hand-edited catalogs in meta/: evidence, judgment, plugin settings, shared rules and the environment (checks 22 to 24, 28 and 58). Pure.
import path from 'path';
import { leaves } from '../plugin-settings-command.mts';
import { ENTRY_FLAGS, SIGNAL_KINDS } from '../scan-evidence/constants.mts';
import { MAX_ENV_QUESTIONS, NODE_PLATFORMS, SEED_DECISIONS } from './constants.mts';
import type { EnvCatalog, EnvMigrations, EvidenceCatalog, JudgmentCatalog, Layer, PluginSettingsCatalog, SharedRules } from './types.mts';
import { escapeRegExp } from '../core/values.mts';

// Lint the evidence catalog (meta/evidence.json) against the
// artifact rosters: a typo'd key silently never matches (the scan just skips it),
// and a regex signal without a label surfaces as raw regex in the guided commands'
// consent tables.
export function lintEvidenceCatalog(catalog: EvidenceCatalog, rosters: Record<Layer, Set<string>>): string[]
{
    const out: string[] = [];
    const layers: Record<Layer, string> = { skills: 'skill', mcps: 'mcp', plugins: 'plugin' };
    for (const key of Object.keys(catalog))
    {
        if (key !== '_comment' && !(key in layers))
        {
            out.push(`evidence.json has unknown layer '${key}' - the scan reads only skills/mcps/plugins, so its entries would silently never match`);
        }
    }

    for (const [layer, singular] of Object.entries(layers) as [Layer, string][])
    {
        for (const [name, entry] of Object.entries(catalog[layer] || {}))
        {
            if (!rosters[layer].has(name))
            {
                out.push(`evidence.json names ${singular} '${name}' which is not in the ${layer} roster - the signal would silently never match`);
            }

            for (const kind of Object.keys(entry))
            {
                if (!kind.startsWith('_') && !SIGNAL_KINDS.includes(kind) && !ENTRY_FLAGS.includes(kind))
                {
                    out.push(`evidence.json ${singular} '${name}' has unknown signal kind '${kind}' - the scan reads only ${SIGNAL_KINDS.join('/')}, so it would silently never match`);
                }
            }

            for (const kind of ['csprojContent', 'content'])
            {
                for (const signal of entry[kind] || [])
                {
                    if (typeof signal === 'string' || typeof signal.label !== 'string' || signal.label.trim() === '')
                    {
                        out.push(`evidence.json ${singular} '${name}' has a ${kind} signal without a label - consent tables would show the raw regex`);
                    }
                }
            }
        }
    }

    return out;
}

// Lint the judgment catalog (meta/judgment.json) against the artifact
// rosters: refs are '<category>:<name>' and a typo'd ref silently never fires; every overlap
// item needs its unique gap (the keep decision hinges on it); versionConflicts need an integer
// threshold; occasionBound cadences must be non-empty.
export function lintJudgmentCatalog(catalog: JudgmentCatalog, rosters: Record<string, Set<string> | undefined>): string[]
{
    const out: string[] = [];
    const plural: Record<string, string> = { skill: 'skills', agent: 'agents', mcp: 'mcps', plugin: 'plugins' };
    const known = (ref: string): boolean =>
    {
        const i = ref.indexOf(':');
        const layer = plural[ref.slice(0, i)];
        const roster = layer ? rosters[layer] : undefined;
        return roster !== undefined && roster.has(ref.slice(i + 1));
    };
    const checkRef = (ref: string, where: string): void => { if (!known(ref)) out.push(`judgment.json ${where} names '${ref}' which resolves to no known artifact - it would silently never fire`); };

    for (const o of catalog.overlaps || [])
    {
        const items = o.items || [];
        if (items.length < 2) out.push('judgment.json has an overlap with fewer than 2 items - nothing to overlap');
        if (typeof o.shared !== 'string' || o.shared.trim() === '') out.push(`judgment.json overlap [${items.join(', ')}] has no shared capability text`);
        for (const ref of items)
        {
            checkRef(ref, 'overlap');
            const gap = (o.gaps || {})[ref];
            if (typeof gap !== 'string' || !gap.trim()) out.push(`judgment.json overlap item '${ref}' has no gap - the keep decision hinges on each side's unique gap`);
        }
    }

    for (const c of catalog.versionConflicts || [])
    {
        checkRef(c.item, 'versionConflicts');
        for (const field of ['package', 'conflict', 'survives'] as const)
        {
            const value = c[field];
            if (typeof value !== 'string' || !value.trim()) out.push(`judgment.json versionConflicts '${c.item}' is missing '${field}'`);
        }
        if (!/^\d+$/.test(String(c.below || ''))) out.push(`judgment.json versionConflicts '${c.item}' has non-integer below '${c.below}'`);
    }

    for (const [ref, cadence] of Object.entries(catalog.occasionBound || {}))
    {
        checkRef(ref, 'occasionBound');
        if (typeof cadence !== 'string' || cadence.trim() === '') out.push(`judgment.json occasionBound '${ref}' has an empty cadence - the cadence IS the citation`);
    }

    return out;
}

// 28. The plugin-settings catalog (meta/plugin-settings.json) - the same silent-miss class as
// evidence.json, one layer out: a row for a plugin the stack does not install is never offered,
// and a key the plugin does not read is a no-op the user still gets asked about. The version the
// keys were read from is part of the row, so an upstream rename is traceable rather than silent.
export function lintPluginSettings(catalog: PluginSettingsCatalog, pluginRoster: Set<string>): string[]
{
    const out: string[] = [];
    for (const key of Object.keys(catalog))
    {
        if (key !== '_comment' && key !== 'plugins') out.push(`plugin-settings.json has unknown top-level key '${key}' - the tool reads only 'plugins'`);
    }

    for (const [name, entry] of Object.entries(catalog.plugins || {}))
    {
        if (!pluginRoster.has(name)) out.push(`plugin-settings.json names plugin '${name}', which is not in the plugins roster - its settings would never be offered`);
        // The note must name THIS plugin and a version - a row copied from a sibling keeps the
        // sibling's name and reads as verified while pointing at the wrong package's keys. The
        // INSTALLED version cannot be compared here: the PLUGINS manifest pins no version (it
        // installs newest), so that half is the walk's job, where `claude plugin list` is readable.
        if (!new RegExp(`^${escapeRegExp(name)} \\d+\\.\\d+\\.\\d+`).test(String(entry.verified || ''))) out.push(`plugin-settings.json '${name}' needs a \`verified\` note opening with '${name} <version>' - the exact plugin and version its keys were read from, since a key the plugin does not read is a silent no-op and a row copied from another plugin reads as verified`);
        if (!Array.isArray(entry.targets) || !entry.targets.length) { out.push(`plugin-settings.json '${name}' has no targets`); continue; }
        for (const t of entry.targets)
        {
            if (!t.file || path.isAbsolute(t.file) || t.file.includes('..')) out.push(`plugin-settings.json '${name}' target file must be a relative path inside the account config dir, got '${t.file}'`);
            if (!t.settings || typeof t.settings !== 'object') { out.push(`plugin-settings.json '${name}' target '${t.file}' has no settings object`); continue; }
            for (const group of Object.keys(t.settings))
            {
                if (!((t.why || {})[group])) out.push(`plugin-settings.json '${name}' target '${t.file}' changes '${group}' with no \`why\` - a recommendation the user cannot weigh is not one`);
            }
            // PL-06: an `on_platform` row changes, on one Node platform, a value `settings` already sets - so its why
            // covers it; a misspelt platform would silently never apply, a new key would carry no why.
            if (t.on_platform === undefined) continue;
            if (!t.on_platform || typeof t.on_platform !== 'object' || Array.isArray(t.on_platform)) { out.push(`plugin-settings.json '${name}' target '${t.file}' on_platform must be an object of platform -> settings`); continue; }
            const own = new Set(leaves(t.settings).map(([k]) => k));
            for (const [platform, over] of Object.entries(t.on_platform))
            {
                if (!NODE_PLATFORMS.includes(platform)) out.push(`plugin-settings.json '${name}' target '${t.file}' on_platform names '${platform}', which is no Node process.platform (${NODE_PLATFORMS.join(', ')}) - it would never apply`);
                for (const [key] of leaves(over && typeof over === 'object' ? over : {}))
                    if (!own.has(key)) out.push(`plugin-settings.json '${name}' target '${t.file}' on_platform.${platform} sets '${key}', which its settings do not - a platform row only changes a value the target already sets, so its why covers it`);
            }
        }
    }

    return out;
}

// Lint the shared-rules registry (meta/shared-rules.json): each entry is ONE rule whose text
// deliberately lives in several stack files (a canonical owner + inline restatements, no prose
// cross-mentions). Every copy is pinned by a marker phrase from that file's own wording,
// matched whitespace-normalized so md line wrapping cannot break it. A copy edited or deleted
// breaks its marker -> the finding lists every other copy, forcing the sync mechanically.
// `readFile` reads a copy by its path from the repo root and throws where there is none.
export function lintSharedRules(registry: SharedRules, readFile: (file: string) => string): string[]
{
    const out: string[] = [];
    const squash = (s: string): string => s.replace(/\s+/g, ' ');
    for (const [name, rule] of Object.entries(registry.rules || {}))
    {
        const copies = [
            ...(rule.owner ? [{ ...rule.owner, role: 'owner' }] : []),
            ...(rule.sites || []).map(s => ({ ...s, role: 'site' })),
        ];
        if (!rule.owner) out.push(`shared-rules '${name}' has no owner - the canonical copy must be named`);
        if (copies.length < 2) out.push(`shared-rules '${name}' lists fewer than 2 copies - nothing shared to sync`);

        for (const copy of copies)
        {
            if (typeof copy.marker !== 'string' || copy.marker.trim() === '')
            {
                out.push(`shared-rules '${name}' ${copy.role} ${copy.file} has an empty marker`);
                continue;
            }

            let content: string;
            try
            {
                content = readFile(copy.file);
            }
            catch
            {
                out.push(`shared-rules '${name}' ${copy.role} names missing file ${copy.file}`);
                continue;
            }

            if (!squash(content).includes(squash(copy.marker)))
            {
                const others = copies.filter(c => c !== copy).map(c => c.file).join(', ');
                out.push(`shared-rules '${name}': marker not found in ${copy.file} - the copy was edited or removed; sync the other copies (${others}), then update the markers`);
            }
        }
    }

    return out;
}

// The environment catalog (meta/environment.json) is the ONE list the three guided commands read
// for the settings.json `env` block - and the Node seed (scripts/install/settings.mts) is what
// actually seeds it. settings.mts seeds most rows GENERICALLY, looping over this very catalog
// (applyEnv's absent-only pass), so that direction is true by construction. The four rows it names
// LITERALLY - the two `written: true` keys it sets outside that loop, and the two DECISIONS (docs
// versioning, hooks-off) it special-cases by name - are the ones a rename can desync, so those are
// checked against the seed's own source text.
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
    if (!Array.isArray(catalog.env)) return ['environment.json has no `env` array - the guided commands would read an empty environment layer'];
    const rows = catalog.env as Record<string, unknown>[];

    const namedInSeed = new Set([...seedSrc.matchAll(/ALFRED_CODE_[A-Z0-9_]+/g)].map((m) => m[0]));
    const keys = new Set<unknown>();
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
        if (row.written && !namedInSeed.has(String(row.key))) { out.push(`environment.json ${row.key} is marked written, but scripts/install/settings.mts never names it literally - the Node seed would never set it`); }
    }
    // The two DECISIONS are special-cased by literal key name, never fed through the generic loop -
    // both a catalog row and a mention in the seed's own source are required, or the special case
    // silently stops applying on one side.
    for (const key of SEED_DECISIONS)
    {
        if (!keys.has(key)) { out.push(`scripts/install/settings.mts special-cases ${key}, which environment.json does not list`); }
        if (!namedInSeed.has(key)) { out.push(`${key} is a catalog row, but scripts/install/settings.mts does not name it - the special case moved or was removed`); }
    }
    // init's install phase asks the `ask: true` rows on its environment screen, and the tool caps a call at four
    // questions; a row with `asked_with` rides along with another row's question. The screen goes in calls of four, the
    // second from init-env-more.md (2026-10-27, ALFRED_CODE_MAXIMUM_RUN_AGENTS), so past eight a question has no call.
    const asked = rows.filter(r => r.ask && !r.asked_with).length;
    if (asked > MAX_ENV_QUESTIONS) { out.push(`environment.json asks ${asked} questions on init's environment screen - init asks them in calls of four, at most two calls (${MAX_ENV_QUESTIONS} rows); fold one row into another with asked_with, or stop asking it`); }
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
