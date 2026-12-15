import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rulesFor } from '../../stack/hooks/rules-session-command.mts';
import { frontmatterOf, frontmatterValue, injectedRuleText, listedTools } from '../always-on-surface.mts';
import { findDuplicates } from '../find-duplicate-rules.mts';
import { accountPaths, bodyOf, enabledPlugins, grantedServers, listAgents, membersEntered, memoryFiles, ownerOfPlugin, parseList, pluginComponents, readJson, readSoft, realOr, ROOT, settingsLayers, stackInventory } from './inventory.mts';
import type { Json, Layer, Member, SurfaceOptions } from './inventory.mts';
import { ACCOUNT_SKIP, collectHooks, matches, probeContext, probeWrites, runHook, snapshot } from './hooks.mts';
import type { Hook, HookSource, Writes } from './hooks.mts';

export interface Row
{
    loadPoint: string; owner: string; source: string; chars: number; note: string; loader?: boolean; listing?: 'skill' | 'agent';
    seat?: boolean; hook?: boolean; run?: string; counted?: boolean;
}
export interface Flag { kind: string; detail: string }
interface SkillEntry { file: string; owner: string; name: string; listed: string; fm: string; body: string; source: string }
interface AgentEntry { file: string; owner: string; name: string; listed: string; fm: string; body: string }
interface Server { name: string; tool: string; owner: string; scope: string; spec: Json; note?: string; pluginRoot?: string }
// A text the probe counts as sent to the model: a memory file, a rule or a hook's output.
interface Injection { path: string; text: string; injected: boolean; loader?: boolean }
interface RuleFile { file: string; owner: string; loader?: true }
// One hook run the probe makes: the event, the matcher value it fires on, and the payload.
interface ProbeRun { event: string; value: string; point: string; payload: Record<string, unknown>; label?: string }
interface Totals
{
    perLoadPoint: Record<string, number>; sessionStartByOwner: Record<string, number>;
    skillListing: { chars: number; entries: number; manualOnly: number; budget: number | null; status: string };
    agentListing: { chars: number; entries: number; denied: number };
    alwaysOnCap: number | null; window: number;
}
export interface Surface { project: string; rows: Row[]; flags: Flag[]; totals: Totals; notMeasured: string[]; writes: Writes; members: Member[] }

// The listing truncates each entry here unless settings say otherwise (skillListingMaxDescChars, the skills docs).
const LISTING_MAX_DESC = 1536;

const SAMPLE_PROMPTS = ['fix the failing test in src/index.ts', 'what does this project do?'];
const SAMPLE_TOOLS = ['Bash', 'PowerShell', 'Monitor', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Grep', 'Glob',
    'Agent', 'Task', 'Skill', 'AskUserQuestion', 'WebFetch', 'WebSearch', 'ToolSearch', 'LSP'];
const SAMPLE_SOURCES: Record<string, string[]> = { SessionStart: ['startup', 'resume', 'clear', 'compact', 'fork'], PreCompact: ['manual', 'auto'] };

export const LOAD_POINTS = ['session-start', 'per-turn', 'per-tool', 'path-scoped', 'seat-dispatch', 'compaction', 'stop'];

export function surface(projectRoot: string, options: SurfaceOptions = {}): Surface
{
    projectRoot = realOr(projectRoot);
    const inventory = options.inventory || stackInventory();
    const account = accountPaths({ configDir: options.configDir, env: options.env || process.env, home: options.home || os.homedir() });
    const rows: Row[] = [];
    const flags: Flag[] = [];
    const notMeasured: string[] = [];
    const add = (row: Omit<Row, 'note'> & { note?: string }): number => rows.push({ note: '', ...row });
    const rel = (p: string): string => path.relative(projectRoot, p) || '.';

    const layers = settingsLayers(projectRoot, account);
    for (const l of layers)
        if (l.error) flags.push({ kind: 'unreadable', detail: `${l.scope} settings (${l.scope === 'user' ? '~config/settings.json' : rel(l.file)}) is not valid JSON - ${l.error}; read as empty` });
    // Every layer shapes the session, the user's included; --with-user only decides what is SHOWN as the user's own.
    const userLayer = (l: Layer): boolean => l.scope === 'user';
    const values = (key: string): Json[] => layers.map((l) => l.value && l.value[key]).filter((v) => v !== undefined && v !== null);
    const deny = values('permissions').flatMap((p) => (Array.isArray(p.deny) ? p.deny : []));
    const deniedAgents = new Set(deny.map((d) => (/^Agent\((.+)\)$/.exec(d) || [])[1]).filter(Boolean));
    const overrides = Object.assign({}, ...values('skillOverrides').filter((v) => typeof v === 'object'));
    const maxDesc = Number(values('skillListingMaxDescChars').pop()) || LISTING_MAX_DESC;

    // Memory files and pathless rules - sent at session start; path-scoped rules wait for a matching read.
    const injections: Injection[] = [];
    for (const m of memoryFiles(projectRoot))
    {
        // The stack seeds AGENTS.md from its template and the project writes its top; CLAUDE.md is the project's own.
        const owner = path.basename(m.source) === 'AGENTS.md' ? 'generated' : 'project';
        add({ loadPoint: 'session-start', owner, source: m.source, chars: m.chars, note: m.note });
        if (m.text) injections.push({ path: `memory:${m.source}`, text: m.text, injected: false });
    }
    const ruleOwner = (name: string): string => (inventory.rules.has(name) ? 'house' : inventory.generated.has(name) ? 'generated' : 'project');
    const installedSkillNames = new Set<string>();
    const skillEntries: SkillEntry[] = [];
    // Where a file is printed from: the project's own path, `<plugin>:<path in the plugin>`, or `~config/<path>`.
    const shown = (file: string, pluginName: string | undefined, pluginRoot: string | undefined): string => (pluginRoot ? `${pluginName}:${path.relative(pluginRoot, file)}`
        : file.startsWith(projectRoot) ? rel(file) : `~config/${path.relative(account.dir, file)}`);
    const pushSkill = (file: string, owner: string, plugin: { name?: string; root?: string; commandNames?: Record<string, string> } = {}, command = false): void =>
    {
        const text = readSoft(file);
        if (text === null) return;
        const fm = frontmatterOf(text);
        const name = frontmatterValue(fm, 'name') || (command ? (plugin.commandNames || {})[file] || path.basename(file, '.md') : path.basename(path.dirname(file)));
        installedSkillNames.add(name);
        skillEntries.push({ file, owner, name, listed: plugin.name ? `${plugin.name}:${name}` : name, fm, body: bodyOf(text), source: shown(file, plugin.name, plugin.root) });
    };
    const ruleFiles: RuleFile[] = [];
    const walkRules = (dir: string, owner: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walkRules(p, owner);
            else if (e.name.endsWith('.md')) ruleFiles.push({ file: p, owner: owner || ruleOwner(e.name.slice(0, -3)) });
        }
    };
    walkRules(path.join(projectRoot, '.claude', 'rules'), '');
    // The rule loader's own (the store, a workspace root's included); a native file of the same name is counted above.
    try
    {
        const loaded = rulesFor(projectRoot);
        const real = fs.realpathSync.native(projectRoot);   // the loader's spelling; Windows expands an 8.3 name the root keeps
        for (const x of [...loaded.always, ...loaded.scoped]) ruleFiles.push({ file: path.join(projectRoot, path.relative(real, x.file)), owner: ruleOwner(x.name), loader: true });
    }
    catch { /* a loader or a root that throws: the native rules alone */ }
    if (options.withUser) walkRules(path.join(account.dir, 'rules'), 'user');

    // Skills: the project's copies, the user's own (with --with-user), and every enabled plugin's.
    for (const d of (() => { try { return fs.readdirSync(path.join(projectRoot, '.claude', 'skills')).sort(); } catch { return []; } })())
        pushSkill(path.join(projectRoot, '.claude', 'skills', d, 'SKILL.md'), inventory.skills.has(d) ? 'house' : 'project');
    if (options.withUser)
        for (const d of (() => { try { return fs.readdirSync(path.join(account.dir, 'skills')).sort(); } catch { return []; } })())
            pushSkill(path.join(account.dir, 'skills', d, 'SKILL.md'), 'user');
    if (options.withUser)
    {
        const userMemory = path.join(account.dir, 'CLAUDE.md');
        const text = readSoft(userMemory);
        if (text !== null) add({ loadPoint: 'session-start', owner: 'user', source: '~config/CLAUDE.md', chars: injectedRuleText(text).length, note: 'user memory file' });
    }

    const agentEntries: AgentEntry[] = [];
    const pushAgent = (file: string, owner: string, prefix: string): void =>
    {
        const text = readSoft(file);
        if (text === null) return;
        const fm = frontmatterOf(text);
        if (!fm.trim()) return;   // a file with no frontmatter is no seat
        const name = frontmatterValue(fm, 'name') || path.basename(file, '.md');
        agentEntries.push({ file, owner, name, listed: prefix ? `${prefix}:${name}` : name, fm, body: bodyOf(text) });
    };
    for (const f of listAgents(path.join(projectRoot, '.claude', 'agents'))) pushAgent(path.join(projectRoot, '.claude', 'agents', f), 'project', '');
    if (options.withUser) for (const f of listAgents(path.join(account.dir, 'agents'))) pushAgent(path.join(account.dir, 'agents', f), 'user', '');

    const hookSources: HookSource[] = [];
    for (const l of layers)
    {
        if (!l.value || !l.value.hooks) continue;
        if (userLayer(l) && !options.withUser) continue;
        hookSources.push({ owner: userLayer(l) ? 'user' : 'project', label: `${l.scope} settings`, map: l.value.hooks });
    }
    const servers: Server[] = [];
    const mcpJson = readJson(path.join(projectRoot, '.mcp.json'));
    if (mcpJson.error) flags.push({ kind: 'unreadable', detail: `.mcp.json is not valid JSON - ${mcpJson.error}` });
    const approved = new Set(values('enabledMcpjsonServers').flat());
    for (const [n, s] of Object.entries((mcpJson.value && mcpJson.value.mcpServers) || {}))
        servers.push({ name: n, tool: `mcp__${n}`, owner: 'project', scope: 'project (.mcp.json)', spec: s, note: approved.size && !approved.has(n) ? 'not approved in enabledMcpjsonServers' : '' });
    const acct = readJson(account.accountFile);
    if (acct.value)
    {
        const proj = (acct.value.projects || {})[projectRoot] || (acct.value.projects || {})[path.resolve(projectRoot)] || {};
        for (const [n, s] of Object.entries(proj.mcpServers || {})) servers.push({ name: n, tool: `mcp__${n}`, owner: 'project', scope: 'local', spec: s });
        for (const [n, s] of Object.entries(acct.value.mcpServers || {})) servers.push({ name: n, tool: `mcp__${n}`, owner: 'user', scope: 'user', spec: s });
    }

    // Enabled plugins - the stack's own entries, the third-party plugins it installs, and the user's.
    const plugins = enabledPlugins(layers);
    let userPluginsHidden = 0;
    // A hidden plugin's servers still answer a seat's grant, so a grant naming one is no dangling cite.
    const hiddenServerTools = new Set();
    for (const [spec, scope] of plugins)
    {
        const owner = ownerOfPlugin(spec, inventory);
        if (owner === 'user' && !options.withUser)
        {
            userPluginsHidden += 1;
            const hidden = pluginComponents(spec, account, projectRoot);
            if (!hidden.missing) for (const n of Object.keys(hidden.servers || {})) hiddenServerTools.add(`mcp__plugin_${hidden.name}_${n}`);
            continue;
        }
        const c = pluginComponents(spec, account, projectRoot);
        if (c.missing) { flags.push({ kind: 'dangling', detail: `${spec} is enabled (${scope}) but not in the plugin cache - it loads nothing` }); continue; }
        const data = path.join(account.dir, 'plugins', 'data', `${c.name}-${c.market}`.replace(/[^A-Za-z0-9_-]/g, '-'));
        for (const f of c.skills) pushSkill(f, owner, c);
        for (const f of c.commands) pushSkill(f, owner, c, true);
        for (const f of c.agents) pushAgent(f, owner, c.name);
        for (const map of c.hooks) hookSources.push({ owner, label: spec, map, pluginRoot: c.root, pluginData: data });
        for (const [n, s] of Object.entries(c.servers || {})) servers.push({ name: n, tool: `mcp__plugin_${c.name}_${n}`, owner, scope: `plugin ${spec}`, spec: s, pluginRoot: c.root });
        for (const [n, s] of Object.entries<Json>(c.lsp || {}))
            add({ loadPoint: 'session-start', owner, source: `${c.name}:.lsp.json`, chars: 0, note: `language server ${n} (${(s && s.command) || '?'}) - diagnostics arrive per edit, no standing text` });
    }
    if (userPluginsHidden) notMeasured.push(`${userPluginsHidden} plugin(s) enabled outside the stack - shown with --with-user`);

    for (const r of ruleFiles)
    {
        const text = readSoft(r.file) || '';
        const fm = frontmatterOf(text);
        const sent = injectedRuleText(text);
        const source = r.owner === 'user' ? `~config/${path.relative(account.dir, r.file)}` : rel(r.file);
        const globs = parseList(fm, 'paths');
        if (globs.length)
        {
            const named = [...installedSkillNames].filter((n) => new RegExp(`\`${n.replace(/[-]/g, '\\-')}\``).test(sent));
            add({ loadPoint: 'path-scoped', owner: r.owner, source, chars: sent.length, note: `paths ${globs.join(', ')}${named.length ? ` - names ${named.join(', ')}` : ''}` });
        }
        else
        {
            add({ loadPoint: 'session-start', owner: r.owner, source, chars: sent.length, note: 'pathless rule', ...(r.loader ? { loader: true } : {}) });
            injections.push({ path: `rule:${source}`, text: sent, injected: false, loader: Boolean(r.loader) });
        }
    }

    // The skill listing: description plus when_to_use, truncated per entry; a manual-only skill is not in it.
    const nameCount = new Map<string, SkillEntry[]>();
    let manualOnly = 0;
    for (const s of skillEntries)
    {
        const bare = s.name;
        nameCount.set(bare, [...(nameCount.get(bare) || []), s]);
        const ov = String(overrides[s.name] || '');
        if (/^true$/i.test(frontmatterValue(s.fm, 'disable-model-invocation')) || ov === 'off' || ov === 'user-invocable-only') { manualOnly += 1; continue; }
        const desc = frontmatterValue(s.fm, 'description') + frontmatterValue(s.fm, 'when_to_use');
        const chars = ov === 'name-only' ? s.listed.length : Math.min(desc.length, maxDesc) + s.listed.length;
        add({ loadPoint: 'session-start', owner: s.owner, source: s.source, chars, note: `skill listing ${s.listed}${desc.length > maxDesc ? ` (truncated from ${desc.length})` : ''}`, listing: 'skill' });
    }
    // A bare name beside a namespaced one shadows it; two namespaces sharing a bare name only overlap - `/setup`
    // then names two commands, and the user has to know which plugin's they mean.
    const nameFlag = (what: string, name: string, homes: { owner: string; listed: string }[]): number => flags.push({ kind: homes.every((h) => h.listed.includes(':')) ? 'name-overlap' : 'name-shadow',
        detail: `${what} '${name}' is ${what === 'skill' ? 'listed' : 'defined'} by ${homes.map((h) => `${h.owner} ${h.listed}`).join(' and ')}` });
    for (const [name, homes] of nameCount) if (homes.length > 1) nameFlag('skill', name, homes);

    // The agent listing: `<name>: <description> (Tools: ...)`; a denied seat leaves it (spike S3,
    // docs/plugin-migration-evidence.md). Its body and preloaded skills are paid at dispatch, not here.
    // A seat's grant of a server this install does not run is a dangling cite: the grant reaches nothing, and its
    // `(Tools: ...)` listing still spells the server out.
    const serverTools = new Set([...servers.map((s) => s.tool), ...hiddenServerTools]);
    const agentCount = new Map<string, AgentEntry[]>();
    let denied = 0;
    for (const a of agentEntries)
    {
        agentCount.set(a.name, [...(agentCount.get(a.name) || []), a]);
        if (deniedAgents.has(a.listed) || deniedAgents.has(a.name)) { denied += 1; continue; }
        const chars = a.listed.length + frontmatterValue(a.fm, 'description').length + listedTools(a.fm).length;
        add({ loadPoint: 'session-start', owner: a.owner, source: a.listed, chars, note: 'agent listing', listing: 'agent' });
        const absent = grantedServers(a.fm).filter((t) => !serverTools.has(t));
        if (absent.length) flags.push({ kind: 'dangling', detail: `seat ${a.listed} is granted ${absent.join(', ')} - no such server in this install` });
        const preload = parseList(a.fm, 'skills');
        const preloadChars = preload.reduce((n, p) => n + (skillEntries.find((s) => s.name === p.split(':').pop())?.body || '').length, 0);
        add({ loadPoint: 'seat-dispatch', owner: a.owner, source: a.listed, chars: a.body.trim().length + preloadChars, seat: true,
            note: `seat body ${a.body.trim().length}${preload.length ? ` + preloaded ${preload.join(', ')} ${preloadChars}` : ''}` });
    }
    for (const [name, homes] of agentCount) if (homes.length > 1) nameFlag('agent', name, homes);
    if (denied) notMeasured.push(`${denied} denied seat(s) left out of the agent listing`);

    // MCP servers: the tool schemas are deferred behind tool search, and a server's instructions arrive at runtime.
    const endpoints = new Map<string, string[]>();
    for (const s of servers)
    {
        const spec = s.spec || {};
        const expand = (v: unknown): string => String(v).replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, s.pluginRoot || '');
        const key = spec.url ? `url ${spec.url}` : `cmd ${[spec.command, ...(spec.args || [])].map(expand).join(' ')}`;
        endpoints.set(key, [...(endpoints.get(key) || []), `${s.name} (${s.scope})`]);
        notMeasured.push(`MCP server ${s.name} (${s.owner}, ${s.scope}) - its instructions and deferred tool names arrive at runtime${s.note ? `; ${s.note}` : ''}`);
    }
    for (const [key, regs] of endpoints) if (regs.length > 1) flags.push({ kind: 'mcp-endpoint', detail: `${regs.join(' and ')} launch one endpoint (${key}) - the lower-ranked registration's tools never load` });

    // Hooks: listed per event; run on a synthetic payload with --run-hooks.
    const hooks = collectHooks(hookSources);
    const shared = new Map<string, string[]>();
    for (const event of new Set(hooks.map((h) => h.event)))
    {
        const samples = /^(Pre|Post)ToolUse/.test(event) ? SAMPLE_TOOLS : SAMPLE_SOURCES[event] || [''];
        for (const v of samples)
        {
            const owners = [...new Set(hooks.filter((h) => h.event === event && matches(h.matcher, v, event)).map((h) => h.owner))];
            if (owners.length < 2) continue;
            const key = `${event}\0${owners.sort().join(', ')}`;
            shared.set(key, [...(shared.get(key) || []), v || '(every)']);
        }
    }
    for (const [key, hits] of shared)
    {
        const [event, owners] = key.split('\0');
        flags.push({ kind: 'shared-event', detail: `${event} ${hits.join('|')}: wired by ${owners} - all run in parallel, no order between them` });
    }

    const loadPointOf = (event: string): string => ({ SessionStart: 'session-start', UserPromptSubmit: 'per-turn', UserPromptExpansion: 'per-turn', PreToolUse: 'per-tool',
        PostToolUse: 'per-tool', SubagentStart: 'seat-dispatch', PreCompact: 'compaction', Stop: 'stop', SubagentStop: 'stop' } as Record<string, string>)[event] || 'per-tool';
    const writes: Writes = { project: [], stray: [] };
    const ran = new Set<Hook>();
    if (options.runHooks)
    {
        const ctx = probeContext(projectRoot, account, layers, options);
        const since = Date.now();
        const before = { project: snapshot(projectRoot, ['.git']), account: snapshot(account.dir, ACCOUNT_SKIP) };
        const seat = agentEntries.find((a) => a.owner === 'house' && !deniedAgents.has(a.listed))?.listed || 'general-purpose';
        const runs: ProbeRun[] = [
            { event: 'SessionStart', value: 'startup', point: 'session-start', payload: { source: 'startup', model: ctx.model } },
            ...SAMPLE_PROMPTS.map((prompt) => ({ event: 'UserPromptSubmit', value: '', point: 'per-turn', payload: { prompt }, label: prompt })),
            { event: 'SubagentStart', value: seat, point: 'seat-dispatch', payload: { agent_type: seat, agent_id: 'surface-seat' } },
            { event: 'PreCompact', value: 'auto', point: 'compaction', payload: { trigger: 'auto', custom_instructions: '' } },
            { event: 'SessionStart', value: 'compact', point: 'compaction', payload: { source: 'compact', model: ctx.model } },
        ];
        try
        {
            for (const run of runs)
                for (const h of hooks.filter((x) => x.event === run.event && matches(x.matcher, run.value, run.event)))
                {
                    ran.add(h);
                    const r = runHook(h, { ...ctx.base, hook_event_name: run.event, ...run.payload }, ctx);
                    const where = `${run.event}${run.value ? `:${run.value}` : ''}${run.label ? ` '${run.label}'` : ''}`;
                    if (r.skipped) { add({ loadPoint: run.point, owner: h.owner, source: h.script, chars: 0, note: `${where} - ${r.skipped}` }); continue; }
                    if (r.timedOut) { flags.push({ kind: 'hook-timeout', detail: `${h.owner} ${h.script} on ${where} ran past ${r.seconds}s` }); continue; }
                    add({ loadPoint: run.point, owner: h.owner, source: h.script, chars: r.context.length, note: `${where} - exit ${r.status}, ${r.ms}ms${r.decision ? `, ${r.decision}` : ''}`, hook: true, run: where });
                    if (r.context) injections.push({ path: `hook:${h.owner}:${h.script}:${run.event}`, text: r.context, injected: true });
                }
        }
        finally
        {
            Object.assign(writes, probeWrites(before, projectRoot, account, ctx.tmp, since));
            fs.rmSync(ctx.tmp, { recursive: true, force: true });
        }
    }
    else notMeasured.push('hook output at session start, per turn, dispatch and compaction - not run (pass --run-hooks on a throwaway fixture)');
    for (const h of hooks.filter((x) => !ran.has(x)))
    {
        const point = loadPointOf(h.event);
        const can = h.event === 'PreToolUse' ? 'may deny' : /^(PostToolUse|UserPromptExpansion)$/.test(h.event) ? 'may inject' : /Stop$/.test(h.event) ? 'may block the stop' : 'may inject';
        add({ loadPoint: point, owner: h.owner, source: h.script, chars: 0, note: `${h.event}${h.matcher ? ` ${h.matcher}` : ''} - ${can}, timeout ${h.timeout || 'default'}`, hook: true });
    }
    for (const w of writes.stray) flags.push({ kind: 'stray-write', detail: `a hook wrote outside the project: ${w.startsWith(account.dir) ? `~config/${path.relative(account.dir, w)}` : w}` });

    // The rule loader's own rules reach a session only as its hook's text: once that hook ran at session start, each store
    // rule is already inside its rows, so the rule row stays in the map uncounted and is no overlap with the text that
    // sent it (a native rule, or any other hook repeating a rule, is still counted and flagged).
    const LOADER = 'rules-session.js';
    const loaderSent = rows.some((r) => r.hook && r.source === LOADER && r.loadPoint === 'session-start' && r.chars > 0);
    if (loaderSent)
        for (const r of rows.filter((x) => x.loader && x.loadPoint === 'session-start')) Object.assign(r, { counted: false, note: `pathless rule - sent by ${LOADER}, counted in its rows` });
    const loaderRules = new Set(injections.filter((i) => i.loader).map((i) => i.path));
    const byLoader = (home: string): boolean => (home.startsWith('hook:') ? home.includes(`:${LOADER}:`) : loaderRules.has(home));
    // An injection that repeats a rule or memory file is paid twice.
    const overlapFiles = injections.map((i) => ({ path: i.path, text: i.text }));
    if (overlapFiles.some((f) => f.path.startsWith('hook:')))
        for (const f of findDuplicates({ files: overlapFiles, registry: {} }))
        {
            const homes = f.homes.map((h) => h.file);
            if (!homes.some((h) => h.startsWith('hook:')) || !homes.some((h) => !h.startsWith('hook:'))) continue;
            if (loaderSent && homes.every(byLoader)) continue;
            flags.push({ kind: 'injection-overlap', detail: `${homes.join(' and ')} share '${(f.homes[0]?.text ?? '').slice(0, 90)}' (score ${f.score.toFixed(2)})` });
        }

    const sum = (pred: (r: Row) => boolean): number => rows.filter((r) => r.counted !== false && pred(r)).reduce((n, r) => n + r.chars, 0);
    const byOwner: Record<string, number> = {};
    for (const r of rows.filter((x) => x.loadPoint === 'session-start' && x.counted !== false)) byOwner[r.owner] = (byOwner[r.owner] || 0) + r.chars;
    const listingChars = sum((r) => r.listing === 'skill');
    const window = Number(options.window) || 200000;
    const fraction = Number(options.listingFraction) || 0;
    // The fraction is of the window in TOKENS and the harness counts the listing in chars, four to a token:
    // measured '39 skills, 19901 chars > 8000 budget' at a 200K window and the 0.01 default (AGENTS.md, 2.1.284).
    const listingBudget = fraction ? Math.floor(window * fraction * 4) : null;
    // Lint check 33's cap, read from its one home so the two never disagree.
    const cap = Number((/const ALWAYS_ON_MAX = (\d+);/.exec(readSoft(path.join(ROOT, 'scripts', 'lint-skills.mts')) || '') || [])[1]) || null;
    // One turn is one prompt's injection, one dispatch is the biggest seat plus what every dispatch is injected;
    // summing the samples or the seats would state a cost no session pays.
    const perRun = (point: string): number =>
    {
        const by = new Map<string, number>();
        for (const r of rows.filter((x) => x.loadPoint === point && x.hook)) by.set(r.run || '', (by.get(r.run || '') || 0) + r.chars);
        return Math.max(0, ...by.values());
    };
    const perPoint = (p: string): number => (p === 'per-turn' ? perRun(p)
        : p === 'seat-dispatch' ? Math.max(0, ...rows.filter((r) => r.loadPoint === p && r.seat).map((r) => r.chars)) + sum((r) => r.loadPoint === p && Boolean(r.hook))
            : sum((r) => r.loadPoint === p));
    const totals: Totals = {
        perLoadPoint: Object.fromEntries(LOAD_POINTS.map((p) => [p, perPoint(p)])),
        sessionStartByOwner: byOwner,
        skillListing: { chars: listingChars, entries: rows.filter((r) => r.listing === 'skill').length, manualOnly, budget: listingBudget,
            status: listingBudget === null ? 'not computed' : listingChars > listingBudget ? 'over' : listingChars === listingBudget ? 'at' : 'within' },
        agentListing: { chars: sum((r) => r.listing === 'agent'), entries: rows.filter((r) => r.listing === 'agent').length, denied },
        alwaysOnCap: cap,
        window,
    };
    if (listingBudget !== null && listingChars > listingBudget)
        flags.push({ kind: 'listing-budget', detail: `skill listing ${listingChars} chars is over the ${listingBudget} budget (${fraction} of a ${window}-token window, four chars a token) - the least-used descriptions are dropped whole` });
    // The harness lists its own bundled skills inside the same budget, and no file here holds them.
    if (listingBudget !== null) notMeasured.push(`Claude Code's own bundled skills share the ${listingBudget}-char listing budget and are not counted - '${totals.skillListing.status}' is the stack's and its plugins' share alone (/doctor estimates the whole listing)`);
    // No machine path leaves the map: the account dir, the project and the home dir print as names, so a report
    // pasted from it carries shapes, never a local path (the repo is public, and so is what is said about it).
    // Every path prints with forward slashes, so a map reads the same on every OS (the gate's Windows leg, 2026-10-16).
    const replacements: [string, string][] = [[account.dir, '~config'], [projectRoot, '<project>'], [os.homedir(), '~']];
    const tidy = (text: unknown): string => replacements
        .reduce((t, [from, to]) => t.split(from).join(to), String(text)).split(path.sep).join('/');
    for (const f of flags) f.detail = tidy(f.detail);
    for (const r of rows) { r.source = tidy(r.source); r.note = tidy(r.note); }
    return { project: path.basename(projectRoot), rows, flags, totals, notMeasured: notMeasured.map(tidy), writes, members: membersEntered(projectRoot) };
}
