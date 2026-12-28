// What the graph is built from - the stack manifest and the item files - and the committed graph.
import fs from 'node:fs';
import path from 'node:path';
import { CORE_DEP_PLUGINS } from '../install/plugins-command.mts';
import { localSkillDirs, readStackManifest } from '../lint-skills/effects.mts';
import { manifestFileList, manifestFlatSet } from '../lint-skills/manifest.mts';
import { AGENTS_DIR } from '../core/repo-paths.mts';
import { CLAUDE_RULES_DIR, SKILLS_DIR } from '../lint-skills/constants.mts';
import type { StackManifest } from '../lint-skills/types.mts';
import { GRAPH_FILE, MCP_COMMON_WORDS } from './constants.mts';
import type { Catalogs } from './types.mts';

/** The markdown files of a folder without their extension, none where there is no folder. */
const markdownNames = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort() : []);

// The plugins every install carries beside the core from another marketplace. They are in the
// catalog like any other - the citers are real edges - but they are NOT droppable and NOT a pick: the
// installer puts them back on every run. The walk's table says so instead of calling them 'required
// by skill x', which reads like something the user still has to pick.
function dependencyPlugins(): string[]
{
    return CORE_DEP_PLUGINS.map((spec) => spec.split('@')[0] ?? '').sort();
}

// The hook catalog: meta/stack-manifest.json's `hooks` list, as basenames sans .js. Hooks are leaf
// picks in the selection (nothing pulls them, they pull nothing), so they only need to exist in the
// catalog for the guided walk's hooks layer and the unknown check.
function hookCatalog(raw: StackManifest): string[]
{
    const hooks = manifestFileList(raw.hooks).map((f) => f.replace(/\.js$/, ''));
    // dedupe: one hook wired on two tools (two matcher entries) is still one catalog hook
    return [...new Set(hooks)].sort();
}

export function catalogs(): Catalogs
{
    const skills = new Set(localSkillDirs());
    const agents = new Set(markdownNames(AGENTS_DIR));
    const raw = readStackManifest();
    const mcpBlock = manifestFlatSet(raw.mcps, (r) => r.name);
    const pluginBlock = manifestFlatSet(raw.plugins, (r) => (r.id.split('@')[0] ?? ''));
    const mcps = new Set([...mcpBlock.active, ...mcpBlock.commented]);
    const plugins = new Set([...pluginBlock.active, ...pluginBlock.commented]);
    // The names a backticked mention may make an edge to: the catalog less its COMMON WORDS.
    const mcpEdges = new Set([...mcps].filter((n) => !MCP_COMMON_WORDS.has(n)));
    return { skills, agents, mcps, mcpEdges, plugins, dependencyPlugins: dependencyPlugins(), hooks: hookCatalog(raw) };
}

/** The texts of a skill: its SKILL.md and its references. */
export function skillTexts(name: string): string[]
{
    const references = path.join(SKILLS_DIR, name, 'references');
    const files = [path.join(SKILLS_DIR, name, 'SKILL.md'), ...markdownNames(references).map((f) => path.join(references, `${f}.md`))];
    return files.filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8'));
}

export const agentText = (name: string): string => fs.readFileSync(path.join(AGENTS_DIR, `${name}.md`), 'utf8');
export const ruleNames = (): string[] => markdownNames(CLAUDE_RULES_DIR);
export const ruleText = (name: string): string => fs.readFileSync(path.join(CLAUDE_RULES_DIR, `${name}.md`), 'utf8');

/** Server to the skills it brings (meta/stack-manifest.json `mcps[].skills`), of the skills the stack has. */
export function bringsSkills(cat: Catalogs): Record<string, { skills: string[] }>
{
    const out: Record<string, { skills: string[] }> = {};
    for (const row of readStackManifest().mcps || [])
    {
        const skills = (Array.isArray(row.skills) ? row.skills : []).filter((s) => cat.skills.has(s)).sort();
        if (skills.length) out[row.name] = { skills };
    }
    return out;
}

export function readCommitted(): string | null
{
    return fs.existsSync(GRAPH_FILE) ? fs.readFileSync(GRAPH_FILE, 'utf8') : null;
}
export const writeCommitted = (text: string): void => fs.writeFileSync(GRAPH_FILE, text);
