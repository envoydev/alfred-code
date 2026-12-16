// THE MANIFEST - the six lists, read from meta/stack-manifest.json.
//
// Until Phase 7b the JSON was generated FROM the sh twin, refusing to build when the ps1 disagreed
// (T0); the twins are deleted now (R33), so the JSON is hand-edited directly and this is its only
// reader. This loader renders it into the entry SPELLINGS the shell twins used to write - `repo|name`,
// `file.js::matcher::event`, `name|args`, `plugin@marketplace` - because every layer of this seed
// still parses those spellings, and `scripts/build-marketplace.mts`'s hook-wiring generator reads the
// rendered `hooks` catalog the same way. `tests/install-manifest.test.mts` pins the loader's own
// contract; `tests/stack-manifest.test.mts` pins the manifest's shape.
//
// A row carrying `active: false` is SHIPPED BUT NOT SEEDED - a real state, not an absence. It stays
// in the catalog (a stamp and an `--installed-only` derivation both need to know the release ships
// it) and out of the default selection.
//
// Two catalogs are kept UNFILTERED: hooks and mcps as SHIPPED. The selection narrows the live lists,
// and the retirement passes have to name every hook and server the stack ever wrote - including the
// ones this run did not pick.
import fs from 'node:fs';
import path from 'node:path';

export interface SkillRow { repo: string; name: string; active?: boolean }
export interface FileRow { file: string; active?: boolean }
export interface HookRow { file: string; matcher?: string; event?: string; active?: boolean }
export interface PluginRow { id: string; active?: boolean }
export interface McpRow { name: string; args: string; active?: boolean }
type Lists = { skills: string[]; agents: string[]; rules: string[]; hooks: string[]; plugins: string[]; mcps: string[] };

/** The shape of meta/stack-manifest.json as this loader reads it; every block may be missing. */
interface RawManifest
{
    skills?: SkillRow[];
    agents?: FileRow[];
    rules?: FileRow[];
    hooks?: HookRow[];
    plugins?: PluginRow[];
    mcps?: McpRow[];
    retired?: Partial<Lists>;
    renamed?: { skills?: Record<string, string>; agents?: Record<string, string>; rules?: Record<string, string>; mcps?: Record<string, string>; hooks?: Record<string, string> };
    renamedTopics?: Record<string, string>;
    umbrellaParts?: Record<string, string[]>;
}

export interface Manifest extends Lists
{
    catalogs: { hooks: string[]; mcps: string[]; plugins: string[]; skills: string[] };
    retired: Lists;
    renamed: { skills: Record<string, string>; agents: Record<string, string>; rules: Record<string, string>; mcps: Record<string, string>; hooks: Record<string, string>; topics: Record<string, string>; parts: Record<string, string[]> };
    rows: RawManifest;
}

type NameKind = 'skills' | 'agents' | 'rules' | 'hooks';
export interface StackNames
{
    skills: Set<string>;
    agents: Set<string>;
    rules: Set<string>;
    hooks: Set<string>;
    renamedSkills: Record<string, string>;
    renamedAgents: Record<string, string>;
}

export const MANIFEST = path.join('meta', 'stack-manifest.json');

const renderHook = (row: HookRow): string => `${row.file}::${row.matcher || ''}::${row.event || ''}`;
const renderSkill = (row: SkillRow): string => `${row.repo}|${row.name}`;
const renderMcp = (row: McpRow): string => `${row.name}|${row.args}`;

export function loadManifest(sourceDir: string): Manifest
{
    const file = path.join(sourceDir, MANIFEST);
    const raw: RawManifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    const active = <Row extends { active?: boolean }>(rows: Row[] | undefined): Row[] => (rows || []).filter((r) => r.active !== false);

    return {
        skills: active(raw.skills).map(renderSkill),
        agents: active(raw.agents).map((r) => r.file),
        rules: active(raw.rules).map((r) => r.file),
        hooks: active(raw.hooks).map(renderHook),
        plugins: active(raw.plugins).map((r) => r.id),
        mcps: active(raw.mcps).map(renderMcp),
        // As SHIPPED - never narrowed by a selection.
        catalogs: {
            hooks: (raw.hooks || []).map(renderHook),
            mcps: (raw.mcps || []).map(renderMcp),
            plugins: (raw.plugins || []).map((r) => r.id),
            skills: (raw.skills || []).map(renderSkill),
        },
        // What a release retired - pruned from a project that still carries it.
        retired: { skills: [], agents: [], rules: [], hooks: [], mcps: [], plugins: [], ...(raw.retired || {}) },
        // What a release RENAMED, old name -> new (a seat by its bare name): the one table update
        // carries a pick, a seat deny and a selection line across. Each old skill or seat is retired
        // too; an MCP name (2.0.0: the role names) is its plugin and server alike, an engine by prefix.
        renamed: {
            skills: { ...((raw.renamed || {}).skills || {}) },
            agents: { ...((raw.renamed || {}).agents || {}) },
            rules: { ...((raw.renamed || {}).rules || {}) },
            mcps: { ...((raw.renamed || {}).mcps || {}) },
            // A hook by its bare name (2026-10-20: guard-answer-length -> guard-answer; 2026-11-22: guard-answer -> communication-reminder, both
            // spellings straight to the new name); its old files are retired too.
            hooks: { ...((raw.renamed || {}).hooks || {}) },
            // A MERGE's old names by the part each became (2026-10-29: the three quality captures in capture-quality) -
            // the top-level `renamedTopics` block; a skillOverrides value and a command re-spelling read it.
            topics: { ...(raw.renamedTopics || {}) },
            // Each MERGE's parts, by the skill they merged into (2026-10-29: the top-level `umbrellaParts` block) - a part
            // no old name had keeps the merge from carrying a skillOverrides value; check 70 reads its targets here.
            parts: { ...(raw.umbrellaParts || {}) },
        },
        rows: raw,
    };
}

// Every name the stack ever shipped a copy under, by kind - the catalog (inactive rows included), the
// renamed map's old names and the retired lists - so a file under `.claude/` is told apart from the
// project's own: `.claude/skills`, `agents`, `rules` and `hooks` are the project's folders too.
// `renamedSkills` / `renamedAgents` are the old -> new maps themselves.
export function stackNames(manifest: Manifest): StackNames
{
    const bare = (list: string[] | undefined, ext: RegExp): string[] => (list || []).map((f) => String(f).replace(ext, ''));
    const rows: RawManifest = manifest.rows || {};
    return {
        skills: new Set([...manifest.catalogs.skills.map((e) => e.split('|').pop() ?? ''), ...Object.keys(manifest.renamed.skills), ...manifest.retired.skills]),
        agents: new Set([...bare((rows.agents || []).map((r) => r.file), /\.md$/), ...Object.keys(manifest.renamed.agents), ...bare(manifest.retired.agents, /\.md$/)]),
        rules: new Set([...bare((rows.rules || []).map((r) => r.file), /\.md$/), ...bare(manifest.retired.rules, /\.md$/)]),
        hooks: new Set([...manifest.catalogs.hooks.map((e) => (e.split('::')[0] ?? '').replace(/\.js$/, '')), ...bare(manifest.retired.hooks, /\.js$/)]),
        renamedSkills: manifest.renamed.skills,
        renamedAgents: manifest.renamed.agents,
    };
}

// A hook's name from its catalog row (`<file>::<event>...`): the file name without its `.js`.
export function hookName(row: string): string
{
    return (row.split('::')[0] ?? '').replace(/\.js$/, '');
}

// M3: a name ONLY the stack uses - its `alfred-` / `project-` prefixes, or a renamed item's old name - of a
// kind `stackNames` read (`skills`, `agents`, `rules`). A catalog name like `typescript`, `npm` or
// `markdown-docs` is a project's own as often as the stack's, so on its own it proves nothing: not an
// install to take over (stamp.js legacySignature), not a copy the stack may overwrite (the library layer).
export function stackOwnName(names: StackNames | null | undefined, kind: NameKind, name: string): boolean
{
    if (!names || !names[kind] || !names[kind].has(name)) return false;
    if (/^(alfred|project)-/.test(name)) return true;
    const was = kind === 'skills' ? names.renamedSkills : kind === 'agents' ? names.renamedAgents : null;
    return was !== null && Object.hasOwn(was, name);
}
