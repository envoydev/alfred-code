// The manifest readers and the catalog, capability, sweep, roster, settings and shared-rule checks, with the helpers the others share.
import fs from 'fs';
import path from 'path';
import { leaves } from '../plugin-settings-command.mts';
import { ENTRY_FLAGS, SIGNAL_KINDS } from '../scan-evidence-command.mts';
import { hiddenChars } from '../../stack/hooks/hidden-chars.mts';
import { type SkillRow, type FileRow, type StackManifest, type Layer, type EvidenceCatalog, type JudgmentCatalog, type PluginSettingsCatalog, type SharedRules, ROOT, SKILLS_DIR, MANIFEST_JSON } from './constants.mts';

/** What a catch clause binds: the message when it is an Error, else the value as text. */
export function errorMessage(err: unknown): string
{
    return err instanceof Error ? err.message : String(err);
}

/** A js-yaml failure reads `reason` before `message`. */
export function yamlFailure(err: unknown): string
{
    if (err instanceof Error) return String(('reason' in err && err.reason) || err.message);
    return String(undefined);
}

/** The test the lint always made on a parsed document: an object, an array included. */
export function isObject(value: unknown): value is Record<string, unknown>
{
    return typeof value === 'object' && value !== null;
}

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

// The manifest reader. Until Phase 7b these four shapes (skill map, file list, flat set, hooks list)
// were parsed out of the sh/ps1 text blocks - now they read meta/stack-manifest.json directly, the
// one hand-edited home for the six lists. Each reader keeps the exact OUTPUT shape its old
// text-parsing twin gave the checks below (Map/Set of active vs commented), so a row's `active:
// false` still means 'shipped but not seeded' - a real state, not an absence.
export function readStackManifest(file?: string): StackManifest
{
    return JSON.parse(fs.readFileSync(file || MANIFEST_JSON, 'utf8'));
}

// SKILLS rows -> {active: Map(name -> repo), commented: Map(name -> repo)}.
export function manifestSkillMap(rows?: SkillRow[]): { active: Map<string, string>; commented: Map<string, string> }
{
    const active = new Map<string, string>();
    const commented = new Map<string, string>();
    for (const row of rows || [])
        (row.active === false ? commented : active).set(row.name, row.repo);
    return { active, commented };
}

// AGENTS / RULES / HOOKS rows -> the ordered list of active `file` names (a hook wired on two
// matchers is two rows, one file - callers that want unique files de-dupe with a Set).
export function manifestFileList(rows?: FileRow[]): string[]
{
    return (rows || []).filter((r) => r.active !== false).map((r) => r.file);
}

export function localSkillDirs(): string[]
{
    return fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
        .filter(e => e.isDirectory())
        .map(e => e.name);
}

// PLUGINS / MCPS rows -> {active: Set(name), commented: Set(name)}. `idOf` picks the row's own name
// field: a plugin's `id` is `name@marketplace` (split on `@`), an MCP row's `name` is already bare.
export function manifestFlatSet<Row extends { active?: boolean }>(rows: Row[] | undefined, idOf: (row: Row) => string): { active: Set<string>; commented: Set<string> }
{
    const active = new Set<string>();
    const commented = new Set<string>();
    for (const row of rows || [])
        (row.active === false ? commented : active).add(idOf(row));
    return { active, commented };
}

// Lint the evidence catalog (meta/evidence.json) against the
// artifact rosters: a typo'd key silently never matches (the scan just skips it),
// and a regex signal without a label surfaces as raw regex in the guided commands'
// consent tables. Pure - main() feeds it the real catalog and rosters; the test
// file exercises it with synthetic ones.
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
// threshold; occasionBound cadences must be non-empty. Pure, like lintEvidenceCatalog.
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

// 30. A CAPABILITY SENTENCE in the stack's own source needs a live probe or it does not ship.
// Three artifacts were caught asserting a harness capability nobody had tested: a deny-list claim
// that the account settings.json `Read(**/config.json)` rule also stops a Bash `cat` (refuted live -
// two cats returned content, is_error:false, zero denial strings in the transcript), a brief handing
// a git-drift question to a seat with no Bash, and the installer comment resting the whole
// SECRET_DENY mechanism on the first claim. A false claim in the SOURCE propagates to every install.
// So: a sentence that says what the harness DOES with a tool, a permission, a hook or a config file
// must carry its evidence within the same comment block - `measured`, `replayed`, `reproduced`,
// `probed`, `verified`, `confirmed` or `proven`. Deliberately narrow: it is the assertion shape that
// shipped false three times, not every sentence with the word 'hook' in it.
const CAP_NOUN = /(deny (list|rule)|denial|permission|PreToolUse|PostToolUse|SessionStart|UserPromptSubmit|Stop hook|matcher|settings\.json|additionalContext|subagent|\.mcp\.json|allowlist)/i;
const CAP_VERB = /(reaches|does not reach|never reaches|blocks|does not block|cannot|is not consulted|expands|does not expand|takes effect|inherits|does not inherit|propagates|never fires)/i;
const CAP_PROOF = /\b(measured|replayed|reproduced|probed|verified|confirmed|proven|proved)\b/i;
export function lintCapabilityClaims(files: { path: string; text: string }[]): string[]
{
    const out: string[] = [];
    for (const { path: rel, text } of files)
    {
        for (const m of text.matchAll(/[^.\n]{40,400}\./g))
        {
            const sentence = m[0];
            // a banner comment ('# INSTALL + UPDATE: ...') or a function header names the mechanism,
            // it does not assert anything about how the harness behaves
            if (/^\s*(#|\/\/)\s*[A-Z][A-Z +_-]{2,}:/.test(sentence)) continue;
            if (/^\s*\w[\w-]*\s*\(\)\s*\{/.test(sentence)) continue;
            if (/^\s*function\s+[\w-]+/.test(sentence)) continue;
            if (!CAP_NOUN.test(sentence) || !CAP_VERB.test(sentence)) continue;
            const ctx = text.slice(Math.max(0, m.index - 800), m.index + sentence.length + 800);
            if (CAP_PROOF.test(ctx)) continue;
            const line = text.slice(0, m.index).split('\n').length;
            out.push(`${rel}:${line} asserts a harness capability with no probe in its comment block - cite the measurement or do not claim it: '${sentence.trim().slice(0, 90)}'`);
        }
    }
    return out;
}

// Check 30's files: the stack's own source under `root` - the rules, the hooks, the installer and the setup plugin - as
// `<dir>/<path>`, dot entries skipped. Code is `.mts` beside the thin `.js` entries since the TypeScript conversion.
const CAPABILITY_SWEEP_FILE = /\.(md|js|mts|sh|ps1)$/;
export function capabilityClaimFiles(root = ROOT): { path: string; text: string }[]
{
    const files: { path: string; text: string }[] = [];
    const walk = (dir: string, rel: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.name.startsWith('.')) continue;
            const full = path.join(dir, e.name);
            const r = `${rel}/${e.name}`;
            if (e.isDirectory()) walk(full, r);
            else if (CAPABILITY_SWEEP_FILE.test(e.name)) files.push({ path: r, text: fs.readFileSync(full, 'utf8') });
        }
    };
    for (const d of ['stack/rules', 'stack/hooks', 'scripts/install', 'setup-plugin']) walk(path.join(root, d), d);
    return files;
}

// Check 32's sweep under `root`: the first em-dash of each shipped file (stack/, setup-plugin/, meta/) as `<file>:<line>`,
// and a finding line for every character nobody can see, scripts/ and tests/ included. A RUN's own output is not shipped text:
// `setup-plugin/evals/results/` holds the eval report and its aggregate JSON, written by Claude Code with its own
// punctuation and re-dated on every run (gitignored for the same reason), so it is not swept.
const VOICE_SWEEP_FILE = /\.(md|js|mts|sh|ps1|json|ya?ml)$/;
const VOICE_SWEEP_SKIP = new Set(['setup-plugin/evals/results']);
export function voiceSweep(root = ROOT): { dashed: string[]; hidden: string[] }
{
    const dashed: string[] = [];
    const hidden: string[] = [];
    const sweep = (dir: string, rel: string): void =>
    {
        if (VOICE_SWEEP_SKIP.has(rel)) return;
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.name.startsWith('.')) continue;
            const full = path.join(dir, e.name);
            const r = `${rel}/${e.name}`;
            if (e.isDirectory()) sweep(full, r);
            else if (VOICE_SWEEP_FILE.test(e.name))
            {
                const text = fs.readFileSync(full, 'utf8');
                // the em-dash is house voice for what SHIPS; scripts/ and tests/ are swept for hidden characters only
                if (!['scripts', 'tests'].includes(rel.split('/')[0] ?? ''))
                {
                    const hit = text.split('\n').findIndex(l => /[\u2014\u2015]/.test(l));
                    if (hit !== -1) dashed.push(`${r}:${hit + 1}`);
                }
                for (const h of hiddenChars(text, e.name)) hidden.push(`hidden character U+${h.hex} at ${r}:${h.line} - write it as an escape`);
            }
        }
    };
    for (const d of ['stack', 'setup-plugin', 'meta', 'scripts', 'tests']) sweep(path.join(root, d), d);
    return { dashed, hidden };
}

// 29. Every DELIBERATE-ONLY skill must be in guard-fresh-session-start-command.mts's ORCHESTRATION list.
// `disable-model-invocation: true` is the skill saying it only ever starts because a person asked
// for it - which is exactly the run that must not start on another finished run's carried history.
// The list was hand-maintained and drifted: four such runs were missing from the live regex, so the
// fresh-session offer never fired for them. Generated from the roster instead of trusted.
export function lintOrchestrationRoster(deliberateSkills: string[], hookSrc: string): string[]
{
    const m = /^const ORCHESTRATION = (\/.*\/);$/m.exec(hookSrc);
    if (!m) return ['guard-fresh-session-start-command.mts: no `const ORCHESTRATION = /.../;` line to check the roster against'];
    let re: RegExp;
    try { re = new RegExp((m[1] ?? '').slice(1, (m[1] ?? '').lastIndexOf('/'))); }
    catch (err) { return [`guard-fresh-session-start-command.mts: ORCHESTRATION is not a usable regex (${errorMessage(err)})`]; }
    return deliberateSkills
        .filter((name) => !re.test(name))
        .map((name) => `${name} declares disable-model-invocation but is absent from guard-fresh-session-start-command.mts's ORCHESTRATION list - the fresh-session offer will never fire for it`);
}

// 28. The plugin-settings catalog (meta/plugin-settings.json) - the same silent-miss class as
// evidence.json, one layer out: a row for a plugin the stack does not install is never offered,
// and a key the plugin does not read is a no-op the user still gets asked about. The version the
// keys were read from is part of the row, so an upstream rename is traceable rather than silent.
// Pure, like lintEvidenceCatalog.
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
        if (!new RegExp(`^${escapeRe(name)} \\d+\\.\\d+\\.\\d+`).test(String(entry.verified || ''))) out.push(`plugin-settings.json '${name}' needs a \`verified\` note opening with '${name} <version>' - the exact plugin and version its keys were read from, since a key the plugin does not read is a silent no-op and a row copied from another plugin reads as verified`);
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
// The values Node's process.platform takes (nodejs.org/api/process.html#processplatform).
const NODE_PLATFORMS = ['aix', 'darwin', 'freebsd', 'linux', 'openbsd', 'sunos', 'win32', 'android'];

// Lint the shared-rules registry (meta/shared-rules.json): each entry is ONE rule whose text
// deliberately lives in several stack files (a canonical owner + inline restatements, no prose
// cross-mentions). Every copy is pinned by a marker phrase from that file's own wording,
// matched whitespace-normalized so md line wrapping cannot break it. A copy edited or deleted
// breaks its marker -> the finding lists every other copy, forcing the sync mechanically.
// Pure, like lintEvidenceCatalog: readFile is injected for testability.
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
