// awareness-layers.mts - the layers the inventory counts: skills, seats and rules, and what a plugin covers.
import path from 'node:path';
import os from 'node:os';
import type { ManifestEntry, PluginRow, RuleRow, SettingsFile, SkillRow } from './awareness-types.mts';
import { CORE_PLUGIN, MODEL_INVOCABLE_BY_DESIGN, SEAT_ROLES } from './awareness-constants.mts';
import { collapse } from './awareness-doc-text.mts';
import { readDir, readJson, readText } from './awareness-io.mts';
import { firstClause, parseFrontmatter } from './awareness-frontmatter.mts';

// ---------------------------------------------------------------- the layers

// One skill's row, from the text of its SKILL.md; `folder` names a skill whose frontmatter does not.
function skillRow(text: string, folder: string): SkillRow
{
    const fm = parseFrontmatter(text);
    const keys: Record<string, string> = fm.ok ? fm.keys : {};
    const name = collapse(keys.name || folder);
    return {
        name,
        slashOnly: /^true$/i.test(collapse(keys['disable-model-invocation'] || '')),
        byDesign: MODEL_INVOCABLE_BY_DESIGN.has(name),
        clause: firstClause(keys.description),
        unreadable: fm.ok ? null : fm.error,
    };
}

export function scanSkills(dir: string): SkillRow[]
{
    const out: SkillRow[] = [];
    for (const e of readDir(dir))
    {
        if (!e.isDirectory()) continue;
        const text = readText(path.join(dir, e.name, 'SKILL.md'));
        if (text === null) continue;
        out.push(skillRow(text, e.name));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

// A seat is a flat `<name>.md` or a folder `<name>/<name>.md` (the store layout; a link to one reads as the folder).
export const scanAgents = (dir: string): string[] => readDir(dir)
    .filter((e) => (e.isFile() && e.name.endsWith('.md')) || (e.isDirectory() && readText(path.join(dir, e.name, `${e.name}.md`)) !== null))
    .map((e) => e.name.replace(/\.md$/, ''))
    .sort((a, b) => a.localeCompare(b));

// A seat from another plugin is addressable ONLY as `<plugin>:<agent>`; the core's seats are linked bare. The
// family is the bare part, so the prefix comes off first.
export const bareSeat = (s: unknown): string => String(s).replace(/^[A-Za-z0-9_-]+:/, '');

export function seatFamilies(seats: string[]): string[]
{
    const fams = new Set<string>();
    for (const raw of seats)
    {
        const s = bareSeat(raw);
        for (const role of SEAT_ROLES) if (s.endsWith(role)) fams.add(s.slice(0, -role.length));
    }
    return [...fams].sort((a, b) => a.localeCompare(b));
}

export function scanRules(dir: string): RuleRow[]
{
    const out: RuleRow[] = [];
    for (const e of readDir(dir))
    {
        if (!e.isFile() || !e.name.endsWith('.md')) continue;
        const fm = parseFrontmatter(readText(path.join(dir, e.name)));
        const raw = fm.ok ? (fm.keys.paths || '') : '';
        const globs = raw ? collapse(raw).replace(/^\[|\]$/g, '').split(',').map((g) => g.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
        out.push({ name: e.name.replace(/\.md$/, ''), globs, pathScoped: globs.length > 0 });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- the plugin-covered branch

// An install whose skills and agents come only from a plugin has no `.claude/skills` at all, and
// that is a NAMED branch, not an empty inventory. The roots are the ENABLED plugins this project
// actually carries - each listing row names its own `installPath` - never a walk of the config
// dir, which would sweep in every marketplace clone and every stale cached version on the machine.
// The entry's OWN item lists, read from the marketplace manifest that ships in the plugin root.
// Returns null when there is no such entry - a plugin with its own root, or a manifest shape this
// does not know - and the caller falls back to scanning the directory.
function entryItems(installPath: string, pluginName: string): { skills: SkillRow[]; agents: string[] } | null
{
    const manifest = (file: string) => readJson(path.join(installPath, '.claude-plugin', file));
    // The plugin's own manifest when it names the plugin and lists its items (the core since the catalog left its repo,
    // 2026-11-14), else a marketplace manifest shipped at the root (an older core).
    const named = manifest('plugin.json') as ManifestEntry | null;
    const own = named && named.name === pluginName && (named.skills || named.agents || named.commands) ? named : null;
    const listed = own ? null : (manifest('marketplace.json') as { plugins?: unknown } | null)?.plugins;
    const entry = own || (Array.isArray(listed) ? (listed as (ManifestEntry | null)[]).find((x) => x && x.name === pluginName) : null);
    // An entry that exists and lists nothing ships nothing - an MCP entry, or the 1.x hooks alias.
    // Returning null there sent it to the directory scan, which handed back all 43 of the shared
    // root's seats under its name (measured: 85 seats where the truth is 42 plus one local extra).
    if (!entry) return null;
    // A path key is one path or an array of them, and a skills path one skill's folder or a folder of them
    // (https://code.claude.com/docs/en/plugins-reference). The plugin's own `skills` adds to its skills/ folder and its
    // `agents` replaces agents/; a marketplace entry at a shared root ships what it lists alone.
    const paths = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((rel) => String(rel).replace(/^\.\//, ''));
    const skills = own ? scanSkills(path.join(installPath, 'skills')) : [];
    for (const rel of paths(entry.skills))
    {
        const dir = path.join(installPath, rel);
        const text = readText(path.join(dir, 'SKILL.md'));
        if (text === null) skills.push(...scanSkills(dir));
        else skills.push(skillRow(text, path.basename(dir)));
    }
    const agents = own && !entry.agents ? scanAgents(path.join(installPath, 'agents')) : paths(entry.agents).map((rel) => path.basename(rel).replace(/\.md$/, ''));
    return { skills: skills.sort((a, b) => a.name.localeCompare(b.name)), agents: agents.sort((a, b) => a.localeCompare(b)) };
}

export function pluginCoveredLayers(pluginRows: PluginRow[]): { skills: SkillRow[]; seats: string[]; from: string[] }
{
    const skills: SkillRow[] = [];
    const seats: string[] = [];
    const from: string[] = [];
    for (const p of pluginRows)
    {
        if (p.state !== 'enabled' || !p.installPath) continue;
        // Two shapes. A plugin with its own root ships `skills/` and `agents/` there and a
        // directory scan is exact. A plugin that SHARES a repo root with its siblings (this stack,
        // from the release that moved them) has the WHOLE repo in its cache, so a scan counts every
        // sibling's items as its own - measured at 860 seats across 20 entries where the truth is
        // 43. The marketplace manifest inside that root is what says which items the entry ships,
        // so it is read first and the scan is only the fallback.
        const listed = entryItems(p.installPath, p.name);
        const s = listed ? listed.skills : [...scanSkills(path.join(p.installPath, 'skills')), ...scanSkills(path.join(p.installPath, 'stack', 'skills'))];
        const a = listed ? listed.agents : [...scanAgents(path.join(p.installPath, 'agents')), ...scanAgents(path.join(p.installPath, 'stack', 'agents'))];
        if (s.length || a.length) from.push(p.name);
        skills.push(...s);
        // The DISPATCH name, which is the only one that resolves - the rule this generates is read at dispatch
        // time. The core's seats are linked under their bare names, so only another plugin's seat is prefixed.
        seats.push(...a.map((name) => (p.name === CORE_PLUGIN ? name : `${p.name}:${name}`)));
    }
    const seen = new Set();
    return {
        skills: skills.filter((s) => (seen.has(s.name) ? false : seen.add(s.name))).sort((a, b) => a.name.localeCompare(b.name)),
        seats: [...new Set(seats)].sort((a, b) => a.localeCompare(b)),
        from,
    };
}

// The seats `permissions.deny` switches off, merged across the account, project and local settings
// (deny rules merge across scopes) - `Agent(<dispatch name>)`, the exact name Claude Code matches. From
// 2.1.0 the core carries every seat and the project denies each one it did not pick: a denied seat is
// not in the listing (spike S3) and fails at dispatch, so the rule must never route to one. An
// unreadable file denies nothing.
export function deniedSeats(projectRoot: string): Set<string>
{
    const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const out = new Set<string>();
    for (const file of [path.join(account, 'settings.json'), path.join(projectRoot, '.claude', 'settings.json'), path.join(projectRoot, '.claude', 'settings.local.json')])
    {
        const data = readJson(file) as SettingsFile | null;
        const deny = data && data.permissions && Array.isArray(data.permissions.deny) ? data.permissions.deny : [];
        for (const rule of deny)
        {
            const m = /^Agent\(([^()\s]+)\)$/.exec(String(rule).trim());
            if (m) out.add(m[1] as string);
        }
    }
    return out;
}
