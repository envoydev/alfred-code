#!/usr/bin/env node
// Build the stack dependency graph (meta/stack-graph.json) from the same
// sources the lint reads. Edges are directional and skills never pull skills:
//   agent  -> skill (declared skills: frontmatter, else body backtick mentions)
//   rule   -> skill / agent (body backtick mentions) + paths from frontmatter
//   skill/agent/rule -> mcp / plugin (body backtick mentions)
// Mentions are BACKTICKED tokens only (the same reliable signal the lint uses),
// so prose words like the English 'memory' never create a false edge.
import fs from 'fs';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import path from 'path';
import * as lint from './lint-skills.mts';

const require = createRequire(import.meta.url);
// --- CRLF normalization, once, at the boundary --------------------------------------------------
// A Windows checkout has CRLF line endings (git's autocrlf converts on the way out), and JS treats
// `\r` as a LINE TERMINATOR: `.` does not match it. So a pattern ending `(#.*)?$` fails on every
// commented line. Text read here is never sensitive to which bytes end a line, so normalize every
// utf8 read and let every regex below stay written for `\n`.
const _readFileSync = fs.readFileSync;
fs.readFileSync = ((p: fs.PathOrFileDescriptor, o?: fs.ReadFileSyncOptions | BufferEncoding | null) =>
{
    if (typeof o === 'string') return o === 'utf8' ? String(_readFileSync(p, o)).replace(/\r\n/g, '\n') : _readFileSync(p, o);
    if (o === undefined || o === null) return _readFileSync(p, o);
    return o.encoding === 'utf8' ? String(_readFileSync(p, o)).replace(/\r\n/g, '\n') : _readFileSync(p, o);
}) as typeof fs.readFileSync;

const yaml = require('js-yaml') as lint.Yaml;

interface Catalogs
{
    skills: Set<string>;
    agents: Set<string>;
    mcps: Set<string>;
    mcpEdges?: Set<string>;
    plugins: Set<string>;
    dependencyPlugins: string[];
    hooks: string[];
}
interface Categories { skills: string[]; agents: string[]; mcps: string[]; plugins: string[] }
interface AgentNode
{
    skills: string[];
    skillsSource: string;
    agents: string[];
    mcps: string[];
    plugins: string[];
    /** The removed `suggests:` mechanism: no node carries it, and a test holds that. */
    suggests?: undefined;
}
interface RuleNode { skills: string[]; agents: string[]; mcps: string[]; plugins: string[]; paths: unknown[] }
export interface StackGraph
{
    generatedBy: string;
    skills: Record<string, { mcps: string[]; plugins: string[] }>;
    agents: Record<string, AgentNode>;
    rules: Record<string, RuleNode>;
    catalog: { mcps: string[]; plugins: string[]; dependencyPlugins: string[]; hooks: string[] };
    mcps: Record<string, { skills: string[] }>;
}

/** A parsed YAML value that is an object (an array included), the test the code always made. */
function isObject(value: unknown): value is Record<string, unknown>
{
    return typeof value === 'object' && value !== null;
}

const { ROOT, SKILLS_DIR, AGENTS_DIR, CLAUDE_RULES_DIR, MANIFEST_JSON } = lint.paths;
export const GRAPH_FILE = path.join(ROOT, 'meta', 'stack-graph.json');

function frontmatterBlock(text: string): string | null
{
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    return m ? (m[1] ?? null) : null;
}

function bodyAfterFrontmatter(text: string): string
{
    const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
    return m ? (m[1] ?? text) : text;
}

// Every distinct backticked token in the text (content between a pair of
// backticks, trimmed). Catalog membership - not a shape regex - decides what is
// an edge, so single-word MCPs (`navigation`, `documentation`) resolve as well as
// hyphenated ones (`chrome-control`). Tokenized LINE BY LINE - a markdown inline-code
// span never crosses a line, so scanning each line independently prevents a stray
// or odd backtick count (including a ```` ```bash ```` fence line) from desyncing
// the open/close pairing into later lines.
function backtickedTokens(text: string): Set<string>
{
    const tokens = new Set<string>();
    for (const line of text.split(/\r?\n/))
    {
        for (const m of line.matchAll(/`([^`]+)`/g)) tokens.add((m[1] ?? '').trim());
    }

    return tokens;
}

// Resolve the owning plugin for a token: either the token itself is a plugin
// catalog name, or its colon prefix (`plugin:skill` namespacing) is.
export function pluginFromToken(token: string, plugins: Set<string>): string | null
{
    if (plugins.has(token)) return token;
    const i = token.indexOf(':');
    if (i === -1) return null;
    const prefix = token.slice(0, i);
    return plugins.has(prefix) ? prefix : null;
}

function catalogs(): Catalogs
{
    const skills = new Set(lint.localSkillDirs());
    const agents = new Set(fs.existsSync(AGENTS_DIR)
        ? fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''))
        : []);
    const raw = lint.readStackManifest();
    const mcpBlock = lint.manifestFlatSet(raw.mcps, (r) => r.name);
    const pluginBlock = lint.manifestFlatSet(raw.plugins, (r) => (r.id.split('@')[0] ?? ''));
    const mcps = new Set([...mcpBlock.active, ...mcpBlock.commented]);
    const plugins = new Set([...pluginBlock.active, ...pluginBlock.commented]);
    // The names a backticked mention may make an edge to: the catalog less its COMMON WORDS.
    const mcpEdges = new Set([...mcps].filter((n) => !MCP_COMMON_WORDS.has(n)));
    return { skills, agents, mcps, mcpEdges, plugins, dependencyPlugins: dependencyPlugins(), hooks: hookCatalog(raw) };
}

// The plugins every install carries beside the core from another marketplace. They are in the
// catalog like any other - the citers are real edges - but they are NOT droppable and NOT a pick: the
// installer puts them back on every run. The walk's table says so instead of calling them 'required
// by skill x', which reads like something the user still has to pick.
function dependencyPlugins(): string[]
{
    const { CORE_DEP_PLUGINS } = require('./install/plugins-command.mts') as typeof import('./install/plugins-command.mts');
    return CORE_DEP_PLUGINS.map((spec) => spec.split('@')[0] ?? '').sort();
}

// The hook catalog: meta/stack-manifest.json's `hooks` list, as basenames sans .js. Hooks are leaf
// picks in the selection (nothing pulls them, they pull nothing), so they only need to exist in the
// catalog for the guided walk's hooks layer and the unknown check.
function hookCatalog(raw?: lint.StackManifest): string[]
{
    const hooks = lint.manifestFileList((raw || lint.readStackManifest()).hooks).map((f) => f.replace(/\.js$/, ''));
    // dedupe: one hook wired on two tools (two matcher entries) is still one catalog hook
    return [...new Set(hooks)].sort();
}

// Catalog MCP names that are also ordinary words a body backticks for its own reasons: the browser
// server (2.0.0's role names) against the WebExtension `browser` namespace or Angular's `browser`
// builder. A mention of one is no edge - read as one, it pulled the droppable browser server into
// every install carrying that item. The browser is proven by a stack seed or evidence instead.
const MCP_COMMON_WORDS = new Set(['browser']);

// Skills whose backticked MCP/plugin mentions are SUBJECT MATTER, not dependencies.
// capture-awareness documents the house routing map for every server so the
// generated agents doc can be stamped from it - selecting it must never lock the whole MCP
// baseline into an install (the skill inventories what IS installed; it calls nothing).
// desktop-automation teaches BOTH desktop servers, one per OS: its mentions of them are the subject, and
// the edge runs the other way (each server brings the skill - the graph's `mcps` block, below).
const DOC_MENTION_SKILLS = new Set(['capture-awareness', 'desktop-automation']);

// Rule body mentions that are NOT dependencies: conditional loads ('in an Ionic
// workspace also load `ionic`') and routing-away prose ('EF logic routes through
// `csharp` instead'). A rule's hard skill edges are the skills it exists to attach;
// these mentions describe when to reach elsewhere, so promoting them blocks valid
// selections (a plain Angular install must not require the ionic skill).
const RULE_MENTION_EXCLUDES: Record<string, Set<string>> = {
    'angular-conventions': new Set(['ionic']),
    'sql-conventions': new Set(['csharp', 'dotnet-data-access']),
    // the dependency is one-way by design: typescript stacks on javascript, never the
    // reverse - a plain-JS install must not be forced to carry the type layer
    'javascript-conventions': new Set(['typescript']),
};

function categorize(tokens: Set<string>, cat: Pick<Catalogs, 'skills' | 'agents' | 'mcps' | 'mcpEdges' | 'plugins'>): Categories
{
    const pick = (set: Set<string>): string[] => [...tokens].filter(t => set.has(t)).sort();
    const plugins = new Set<string>();
    for (const t of tokens)
    {
        const p = pluginFromToken(t, cat.plugins);
        if (p) plugins.add(p);
    }

    return { skills: pick(cat.skills), agents: pick(cat.agents), mcps: pick(cat.mcpEdges || cat.mcps), plugins: [...plugins].sort() };
}

function skillFiles(name: string): string[]
{
    const files = [path.join(SKILLS_DIR, name, 'SKILL.md')];
    const refs = path.join(SKILLS_DIR, name, 'references');
    if (fs.existsSync(refs))
    {
        files.push(...fs.readdirSync(refs).filter(f => f.endsWith('.md')).map(f => path.join(refs, f)));
    }

    return files.filter(fs.existsSync);
}

function bringsSkills(cat: Catalogs): Record<string, { skills: string[] }>
{
    const out: Record<string, { skills: string[] }> = {};
    for (const row of lint.readStackManifest().mcps || [])
    {
        const skills = (Array.isArray(row.skills) ? row.skills : []).filter((s) => cat.skills.has(s)).sort();
        if (skills.length) out[row.name] = { skills };
    }
    return out;
}

export function buildStackGraph(): StackGraph
{
    const cat = catalogs();
    const graph: StackGraph = {
        generatedBy: 'stack-graph',
        skills: {},
        agents: {},
        rules: {},
        catalog: { mcps: [...cat.mcps].sort(), plugins: [...cat.plugins].sort(), dependencyPlugins: cat.dependencyPlugins, hooks: cat.hooks },
        // server -> the skill it brings (meta/stack-manifest.json mcps[].skills): the one edge that points
        // back at a skill, so the skill arrives wherever the server does.
        mcps: bringsSkills(cat),
    };

    for (const name of [...cat.skills].sort())
    {
        const tokens = new Set<string>();
        for (const f of skillFiles(name))
        {
            for (const t of backtickedTokens(fs.readFileSync(f, 'utf8'))) tokens.add(t);
        }

        const c = categorize(tokens, cat);
        graph.skills[name] = DOC_MENTION_SKILLS.has(name) ? { mcps: [], plugins: [] } : { mcps: c.mcps, plugins: c.plugins };
    }

    for (const name of [...cat.agents].sort())
    {
        const text = fs.readFileSync(path.join(AGENTS_DIR, name + '.md'), 'utf8');
        const fmText = frontmatterBlock(text);
        let declared: string[] = [];
        let source = 'none';
        const fmPlugins = new Set<string>();
        if (fmText)
        {
            let meta: unknown = null;
            try { meta = yaml.load(fmText); } catch { meta = null; }
            if (isObject(meta) && Array.isArray(meta.skills))
            {
                const metaSkills: unknown[] = meta.skills;
                // From Phase 3 a house preload carries its plugin prefix (`alfred-code:csharp`),
                // computed from the placement, which is itself computed from THIS graph. So the prefix
                // is stripped back off here: the graph's nodes are bare skill names and stay that way,
                // or the two would define each other. A foreign cite (`superpowers:...`) is a plugin
                // token, never a skill node, and pluginFromToken below is what reads it.
                const bare = metaSkills.map(s => (/^alfred-code(-[a-z0-9-]+)?:/.test(String(s)) ? String(s).split(':').slice(1).join(':') : s));
                declared = bare.filter((s): s is string => typeof s === 'string' && cat.skills.has(s));
                source = 'frontmatter';
                for (const s of metaSkills)
                {
                    const p = pluginFromToken(String(s), cat.plugins);
                    if (p) fmPlugins.add(p);
                }
            }
        }

        const c = categorize(backtickedTokens(bodyAfterFrontmatter(text)), cat);
        const plugins = [...new Set([...fmPlugins, ...c.plugins])].sort();
        // A skill mentioned only in the BODY is a conditional load ('load X when the failure
        // touches Y') - an OPTION, not a requirement. Hard skill edges come solely from the
        // declared frontmatter skills (a preload must exist on disk), and an OPTION produces
        // NO edge at all: an agent must never put a skill into a project's install because its
        // own prose or frontmatter names one. That was the `suggests:` mechanism, removed - it
        // shipped `dotnet-aspire` to a devops project with no Aspire in it and `angular-security`
        // to a WinForms one. What a project actually uses is proven by meta/evidence.json against
        // the project's own manifests; what its stack always needs is a recommendations.json seed.
        if (source !== 'frontmatter' && c.skills.length) source = 'body';
        const skills = source === 'frontmatter' ? declared : [];

        graph.agents[name] = {
            skills: [...skills].sort(),
            skillsSource: source,
            agents: c.agents.filter(a => a !== name),
            mcps: c.mcps,
            plugins,
        };
    }

    if (fs.existsSync(CLAUDE_RULES_DIR))
    {
        for (const file of fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')).sort())
        {
            const name = file.replace(/\.md$/, '');
            const text = fs.readFileSync(path.join(CLAUDE_RULES_DIR, file), 'utf8');
            const fmText = frontmatterBlock(text);
            let paths: unknown[] = [];
            if (fmText)
            {
                try
                {
                    const meta = yaml.load(fmText);
                    if (isObject(meta) && Array.isArray(meta.paths)) paths = meta.paths;
                }
                catch { /* check 18 in the lint already flags bad rule YAML */ }
            }

            const c = categorize(backtickedTokens(bodyAfterFrontmatter(text)), cat);
            const excl = RULE_MENTION_EXCLUDES[name];
            const skills = excl ? c.skills.filter(t => !excl.has(t)) : c.skills;
            graph.rules[name] = { skills, agents: c.agents, mcps: c.mcps, plugins: c.plugins, paths };
        }
    }

    return graph;
}

export function serialize(graph: StackGraph): string
{
    return JSON.stringify(graph, null, 2) + '\n';
}

export function readCommitted(): string | null
{
    return fs.existsSync(GRAPH_FILE) ? fs.readFileSync(GRAPH_FILE, 'utf8') : null;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    const out = serialize(buildStackGraph());
    if (process.argv.includes('--write'))
    {
        fs.writeFileSync(GRAPH_FILE, out);
        console.log(`stack-graph: wrote ${path.relative(ROOT, GRAPH_FILE)}`);
    }
    else if (readCommitted() !== out)
    {
        console.error('stack-graph: committed meta/stack-graph.json is stale - run `node scripts/stack-graph.mts --write`');
        process.exit(1);
    }
    else
    {
        console.log('stack-graph: committed graph is in sync.');
    }
}
