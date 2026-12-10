// INVENTORY vs USE: what a session touched of the installed set.

import fs from 'node:fs';
import path from 'node:path';
import { loadManifest } from '../install/manifest.mts';
import { BRAND } from '../install/brand.mts';
import { projectRelPath } from './doc-touch.mts';
import { applySessionRoster, applySessionRules, byName, readHead, resolveInventory } from './inventory-disk.mts';
import { loadMcpInventory, pluginReaches } from './plugins.mts';
import { globToRe, headingFingerprint, paraDelta, paraFingerprint, skillBodyOf } from './text.mts';
import type { AgentStats, Inventory, InventoryAcc, McpInv, NTs, PluginReg, SkillItem, Stats, UseRow, UseShape, Vintage, VintageRow } from './types.mts';

export type InventoryUse = ReturnType<typeof finishInventoryUse>;

// One accumulator, fed one session at a time, so the rollup over a whole corpus never holds every
// session's stats in memory at once - `used in N of M sessions` is the corpus answer, and the
// never-used set per layer is the question that filed this block.
//
// The installed set is resolved PER SESSION, from that session's own cwd: a corpus spans projects
// that installed different things, and seeding one project's inventory over all of them reports a
// name as unused in projects that never had it. Every name therefore carries `installedIn` beside
// `sessionsUsed`, the unused line names only what was installed somewhere, and the resolution is
// cached by cwd - so the single-project folder, where every session shares one cwd, still resolves
// exactly once.
export function newInventoryUse(plugins: PluginReg): InventoryAcc {
  return {
    plugins, sessions: 0, invCache: new Map(), sources: new Set(), mcpSources: new Set(), vintage: null,
    skills: new Map(), agents: new Map(), rules: new Map(), plugins_: new Map(), mcps: new Map(),
  };
}

// ---------- session VINTAGE: what this session actually loaded ----------
// A report is written days or weeks after the session it grades, and it graded that session
// against TODAY's skill text - 136 of 154 audited reports were built after the rule they cite had
// landed. Two facts settle it, both machine-readable: the install stamp (the version on disk and
// WHEN it was installed, against the session's own window) and the skill BODY the transcript
// carries (`invoked_skills`), compared with the source that same body would be read from now.
// The heading sequence is the comparison, with the char delta beside it: the loaded copy has its
// placeholders expanded, so bytes differ where the document does not.
function buildVintage(inv: Inventory, main: Stats): Vintage {
  const bySkill = new Map((inv.skills || []).map((s): [string, SkillItem] => [s.name, s]));
  const rows: VintageRow[] = [];
  const loaded = main.loadedSkillBodies || {};
  // A name the session ran under a scope or an older release's spelling is looked up as the install keys it now
  // (audit 2026-10-10, 5e550047: three pre-rename skills read 'current source unreachable' beside their renamed files).
  const sourceOf = (name: string): SkillItem | undefined => {
    const hits = [name, String(name).split(':').pop() ?? '', houseBare(name)].map((n) => bySkill.get(n)).filter((e): e is SkillItem => e !== undefined);
    return hits.find((e) => e.file) || hits[0];
  };
  for (const [name, l] of Object.entries(loaded)) {
    // `/init`, `/review` - a harness prompt command expands like a plugin command; only a stack item is graded.
    if (l.via === 'command' && !sourceOf(name) && !name.includes(':')) continue;
    const entry = sourceOf(name);
    const file = entry && entry.file ? entry.file : null;
    const body = file ? skillBodyOf(readHead(file)) : '';
    const cur = body ? { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body) } : null;
    const delta = cur ? cur.chars - l.chars : 0;
    // Paragraphs decide when both sides carry them; a body recorded without them falls back to the char tolerance.
    const pd = cur && l.paras ? paraDelta(l.paras, cur.paras) : null;
    const changed = pd ? Math.max(pd.onlyA, pd.onlyB) : 0;
    const verdict = !cur ? 'current source unreachable - the loaded body is the only copy'
      : cur.headings !== l.headings ? 'DIFFERS - the current source has different sections'
        : pd ? (changed ? `DIFFERS - same sections, ${changed} of ${l.paras.length} paragraph(s) changed (${delta > 0 ? '+' : ''}${delta} chars) in the current source` : 'same')
          : Math.abs(delta) > Math.max(64, Math.round(0.01 * l.chars)) ? `DIFFERS - same sections, ${delta > 0 ? '+' : ''}${delta} chars in the current source`
            : 'same';
    rows.push({ name, how: l.via === 'slash' || l.via === 'command' ? 'slash command' : 'Skill call', loadedChars: l.chars, currentChars: cur ? cur.chars : null, file, verdict, ts: l.ts });
  }
  // A run whose body never reached the transcript is NOT a match - say so rather than comparing
  // against a source nothing proves the session saw.
  const ran = new Set([...Object.keys(main.skillInvocations || {}), ...Object.keys(main.commandInvocations || {})]);
  for (const name of ran) {
    if (loaded[name]) continue;
    const how = main.skillInvocations && main.skillInvocations[name] ? 'Skill call' : 'slash command';
    // `/clear`, `/model`, `/exit` are the harness's own commands, not a skill body anything could
    // be graded against - the same discriminator the SKILLS rows use.
    if (how === 'slash command' && !sourceOf(name) && !name.includes(':')) continue;
    rows.push({ name, how, loadedChars: null, currentChars: null, file: (sourceOf(name) || {}).file || null, verdict: 'body not captured - this transcript carries no loaded copy, so no comparison is possible', ts: null });
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { stamp: inv.stamp || null, drifted: !!inv.drifted, inventoryWhy: inv.why, rows };
}

// The DISK side is cached per cwd and per session vintage (the stamp comparison depends on the
// session's own last timestamp); the session roster is layered on top per session, never cached -
// two sessions sharing a cwd can have been offered different sets.
function inventoryFor(acc: InventoryAcc, inventoryDir: string | null | undefined, main: Stats, bundleDir: string | null | undefined): { inv: Inventory; mcp: McpInv } {
  const cwd = main.cwd;
  // A folder only joins the key when it carries a stamp copy, so a native projects folder still resolves once per cwd.
  const stampDir = bundleDir && fs.existsSync(path.join(bundleDir, 'context', BRAND.stamp)) ? bundleDir : '';
  const key = `${inventoryDir || ''}|${cwd || ''}|${main.firstTs || ''}|${main.lastTs || ''}|${stampDir}`;
  let hit = acc.invCache.get(key);
  if (!hit) {
    const inv = resolveInventory(inventoryDir, cwd, main.lastTs, main.firstTs, stampDir || null);
    hit = { inv, mcp: loadMcpInventory(inv) };
    acc.invCache.set(key, hit);
  }
  return { inv: applySessionRules(applySessionRoster(hit.inv, main, new Set((acc.plugins.list || []).map((p) => p.name))), main), mcp: hit.mcp };
}

// A stack item's name as the inventory keys it: the house plugin scope stripped (`alfred-code:task-solve`), and an
// old name a release renamed read as its new one (manifest `renamed`).
let houseRenamed: Record<string, string> | null = null;
export function houseBare(name: unknown): string {
  if (!houseRenamed) { const { renamed } = loadManifest(path.join(import.meta.dirname, '..', '..')); houseRenamed = { ...renamed.skills, ...renamed.agents }; }
  const bare = String(name || '').replace(new RegExp(`^${BRAND.core}(?:-[a-z0-9-]+)?:`), '');
  return Object.hasOwn(houseRenamed, bare) ? houseRenamed[bare] ?? bare : bare;
}

// 3.12 #5: a member of the scope no session was started in still has an install - read from its own `.claude` (the
// flag's folder for the start project), never the catalog, its every name installed in 0 of 0 sessions.
export function addInventoryOnly(acc: InventoryAcc, dir: string): void {
  const inv = resolveInventory(dir, null, null, null, null);
  installRows(acc, inv, loadMcpInventory(inv), {});
}

export function addSessionUse(acc: InventoryAcc, main: Stats, agents: AgentStats[], inventoryDir: string | null | undefined, bundleDir: string | null | undefined): void {
  acc.sessions += 1;
  const { inv, mcp } = inventoryFor(acc, inventoryDir, main, bundleDir);
  if (!acc.vintage) acc.vintage = buildVintage(inv, main);
  installRows(acc, inv, mcp, main);
  sessionUseRows(acc, inv, main, agents);
}

// One name counted installed once more in `map`.
function installRow(map: Map<string, UseRow>, name: string, source: string, extra?: Partial<UseRow>): UseRow {
  let r = map.get(name);
  if (!r) { r = { name, source, used: 'no', how: {}, firstTs: null, sessionsUsed: 0, installedIn: 0 }; map.set(name, r); }
  r.installedIn += 1;
  // a real project inventory outranks a catalog label, and both outrank 'observed'
  if (source === 'installed' || r.source === 'observed') r.source = source;
  Object.assign(r, extra || {});
  return r;
}

// The installed side of one inventory: each name it holds counted installed once more, the sources it was read from.
function installRows(acc: InventoryAcc, inv: Inventory, mcp: McpInv, main: Pick<Partial<Stats>, 'availableSkills' | 'availableAgents'>): void {
  acc.sources.add(inv.why);
  acc.mcpSources.add(mcp.source);
  const invSource = inv.kind === 'catalog' ? 'catalog' : 'installed';
  // A roster-sourced name is INSTALLED by the session's own record, whatever the disk side is.
  const rostered = (list: string[] | null | undefined): string => (list && list.length ? 'installed' : invSource);
  // `onDisk`: a file backs the name in at least one inventory, as against a name only a roster gave.
  for (const s of inv.skills) installRow(acc.skills, s.name, rostered(main.availableSkills)).onDisk ||= Boolean(s.file);
  for (const a of inv.agents) installRow(acc.agents, a.name, rostered(main.availableAgents)).onDisk ||= Boolean(a.file);
  for (const r of inv.rules) {
    const row = installRow(acc.rules, r.name, invSource);
    // A rule path-scoped in ANY install is observable; only one that is always-on everywhere is not.
    if (!r.alwaysOn) row.alwaysOn = false;
    else if (row.alwaysOn !== false) row.alwaysOn = true;
    if (row.used === 'no' && row.alwaysOn) row.used = 'not observable';
    if (row.used === 'not observable' && row.alwaysOn === false) row.used = 'no';
  }
  for (const m of mcp.names || []) installRow(acc.mcps, m, 'installed');
}

// The used side of one session: every skill, seat, rule, plugin and server it reached.
function sessionUseRows(acc: InventoryAcc, inv: Inventory, main: Stats, agents: AgentStats[]): void {
  const srcs = [main, ...agents.map((a) => a.stats)];
  const seen = new Set<UseRow>();
  const ensure = (map: Map<string, UseRow>, name: string, extra?: Partial<UseRow>): UseRow => {
    let r = map.get(name);
    if (!r) { r = { name, source: 'observed', used: 'no', how: {}, firstTs: null, sessionsUsed: 0, installedIn: 0, ...(extra || {}) }; map.set(name, r); }
    return r;
  };
  const mark = (row: UseRow, how: string, count: number, ts: string | null | undefined): void => {
    if (!count) return;
    row.used = 'yes';
    row.how[how] = (row.how[how] || 0) + count;
    if (ts && (!row.firstTs || ts < row.firstTs)) row.firstTs = ts;
    seen.add(row);
  };

  // The stack's own skills and agents ship as plugins, so a call or a dispatch arrives under the
  // plugin-scoped name (`alfred-code:task-solve-cross`)
  // while the INVENTORY keys everything bare. Joining the two without this strips nothing and the
  // row silently splits in two - one 'installed, never used' and one 'used, not installed'. A
  // FOREIGN namespace (`superpowers:...`) is left whole: it is not this stack's item. A session
  // recorded before 2.0.0 names the same items under the 1.x plugin names, and one recorded before a rename
  // (2.2.0 dropped the `alfred-` prefix) under the old item name - read under the new one (houseBare).

  // --- skills: the Skill tool, the slash route, and the seats' frontmatter preload
  const namespaced = new Map<string, NTs>();   // `<plugin>:<x>` called or typed - the plugin layer's evidence
  const nsPreload = new Map<string, NTs>();    // `<plugin>:<x>` named in a dispatched seat's `skills:` list
  const noteNs = (map: Map<string, NTs>, name: string, n: number, ts: string | null | undefined): void => {
    if (!name.includes(':')) return;
    const ns = name.split(':')[0] ?? '';
    const e = map.get(ns) || { n: 0, firstTs: null };
    e.n += n;
    if (ts && (!e.firstTs || ts < e.firstTs)) e.firstTs = ts;
    map.set(ns, e);
  };
  for (const src of srcs) {
    for (const [name, v] of Object.entries(src.skillInvocations || {})) {
      mark(ensure(acc.skills, houseBare(name)), 'Skill call', v.calls, v.firstTs);
      noteNs(namespaced, name, v.calls, v.firstTs);
    }
    for (const [name, n] of Object.entries(src.commandInvocations || {})) {
      const ts = (src.commandFirstTs || {})[name] || null;
      noteNs(namespaced, name, n, ts);
      // `/clear`, `/model`, `/effort` are the harness's own commands, not skills - a slash turn
      // only counts against the skills layer when a skill of that name is installed, or when its
      // expansion carried a skill body (a manual-only skill is in no roster).
      const isSkill = (src.slashSkillRuns || {})[name];
      if (!acc.skills.has(houseBare(name)) && !isSkill) continue;
      mark(ensure(acc.skills, houseBare(name)), 'slash command', n, ts);
    }
  }

  // --- agents: every dispatch, main session and nested
  const dispatched = new Map<string, NTs>();
  for (const src of srcs) for (const d of src.agentDispatches || []) {
    if (!d.subagentType) continue;
    const e = dispatched.get(d.subagentType) || { n: 0, firstTs: null };
    e.n += 1;
    if (d.ts && (!e.firstTs || d.ts < e.firstTs)) e.firstTs = d.ts;
    dispatched.set(d.subagentType, e);
  }
  for (const [type, e] of dispatched) mark(ensure(acc.agents, houseBare(type)), 'dispatched', e.n, e.firstTs);
  // A seat transcript whose dispatch row sits outside the window (or in another file) is still
  // proof the seat ran - counted apart so the two numbers never merge into a wrong dispatch count.
  for (const a of agents) {
    const t = a.meta && a.meta.agentType;
    if (!t || dispatched.has(t)) continue;
    mark(ensure(acc.agents, houseBare(t)), 'seat transcript', 1, a.stats.firstTs);
  }
  for (const [type, e] of dispatched) {
    const meta = inv.agents.find((x) => x.name === houseBare(type));
    if (!meta) continue;
    for (const sk of meta.skills) {
      mark(ensure(acc.skills, houseBare(sk)), `preloaded via ${type}`, e.n, e.firstTs);
      // A PLUGIN skill named in a seat's preload list is that plugin's body entering the seat's
      // context - plugin use, on a different evidence line from a call the session made itself.
      noteNs(nsPreload, sk, e.n, e.firstTs);
    }
  }
  // A seat whose definition is not on disk here (a plugin-served seat, a bundle read on another machine) still proves
  // its preloads in its own transcript; a seat the frontmatter route above already credited is not counted twice.
  for (const a of agents) {
    const t = a.meta && a.meta.agentType;
    const pre = Object.entries((a.stats && a.stats.preloadedSkills) || {});
    if (!pre.length) continue;
    const fm = t && inv.agents.find((x) => x.name === houseBare(t));
    if (fm && fm.skills && fm.skills.length && dispatched.has(t)) continue;
    for (const [sk, ts] of pre) {
      mark(ensure(acc.skills, houseBare(sk)), `preloaded via ${t || 'a seat'}`, 1, ts);
      noteNs(nsPreload, sk, 1, ts);
    }
  }

  // --- rules: two direct records, then the glob proxy as the floor under them
  for (const src of srcs) for (const [file, e] of Object.entries(src.ruleAttachments || {})) {
    const row = ensure(acc.rules, file, { alwaysOn: false, globs: [] });
    mark(row, 'attached (transcript record)', e.records || 0, e.firstTs);
    mark(row, 'shell-route notice', e.shellNotices || 0, e.firstTs);
    mark(row, 'rule loader block', e.loaderBlocks || 0, e.firstTs);
  }
  for (const r of inv.rules) {
    if (r.alwaysOn || !r.globs.length) continue;
    const res = r.globs.map(globToRe);
    let n = 0;
    let first: string | null = null;
    for (const src of srcs) for (const [p, t] of Object.entries(src.fileTouches || {})) {
      const rel = projectRelPath(p, src.cwd || main.cwd);
      if (rel == null || !res.some((re) => re.test(rel))) continue;
      n += t.n;
      if (t.firstTs && (!first || t.firstTs < first)) first = t.firstTs;
    }
    const globRow = acc.rules.get(r.name);
    if (globRow) mark(globRow, 'glob proxy', n, first);
  }

  // --- MCP servers
  for (const src of srcs) for (const [server, m] of Object.entries(src.mcp || {})) mark(ensure(acc.mcps, server), 'calls', m.calls, m.firstTs);

  // --- plugins: which ones this session HAD, then what it did with them. Had = a registry record
  // reaches the session (`pluginReaches`), or the session's own roster lists a skill or agent under
  // the plugin's namespace. Used = a namespaced skill or command, one of its agents dispatched, a
  // `mcp__plugin_<p>_...` call, one of its hooks on record, or, for a language server, a
  // diagnostics attachment for an extension it maps (else an `LSP` call, which names no file).
  // A use the registry never placed there still proves the plugin was loaded, so it counts as
  // installed in that session too - `used` can never outrun `installed`.
  const plugins = acc.plugins.list || [];
  const rosterNs = new Set([...(main.availableSkills || []), ...(main.availableAgents || [])]
    .filter((n) => String(n).includes(':')).map((n) => String(n).split(':')[0]));
  const loadedHere = new Set(plugins.filter((p) => rosterNs.has(p.name) || pluginReaches(acc.plugins, p, main)).map((p) => p.name));
  // One hook command or file extension several plugins declare goes to the ones this session had,
  // and to every claimant only when it had none of them.
  const owners = <T extends { name: string }>(cands: T[]): T[] => {
    const here = cands.filter((p) => loadedHere.has(p.name));
    return here.length ? here : cands;
  };
  const tally = (key: 'hookCommands' | 'diagnostics'): Map<string, NTs> => {
    const m = new Map<string, NTs>();
    for (const src of srcs) for (const [k, e] of Object.entries(src[key] || {})) {
      const t = m.get(k) || { n: 0, firstTs: null };
      t.n += e.n;
      if (e.firstTs && (!t.firstTs || e.firstTs < t.firstTs)) t.firstTs = e.firstTs;
      m.set(k, t);
    }
    return m;
  };
  const lsp: NTs = { n: 0, firstTs: null };
  for (const src of srcs) {
    const t = (src.toolCalls || {}).LSP;
    if (!t) continue;
    lsp.n += t.calls;
    if (t.firstTs && (!lsp.firstTs || t.firstTs < lsp.firstTs)) lsp.firstTs = t.firstTs;
  }
  const pluginRow = (p: { name: string }): UseRow => ensure(acc.plugins_, p.name);
  for (const p of plugins) {
    const ns = namespaced.get(p.name);
    if (ns) mark(pluginRow(p), 'namespaced skill/command', ns.n, ns.firstTs);
    const pre = nsPreload.get(p.name);
    if (pre) mark(pluginRow(p), 'preloaded skill', pre.n, pre.firstTs);
    for (const ag of p.agents) { const dp = dispatched.get(ag); if (dp) mark(pluginRow(p), `agent ${ag}`, dp.n, dp.firstTs); }
    for (const src of srcs) {
      const pm = (src.pluginMcp || {})[p.name];
      if (pm) for (const [sv, n] of Object.entries(pm.servers)) mark(pluginRow(p), `mcp ${sv}`, n, pm.firstTs);
    }
    if (/-lsp$/.test(p.name) && lsp.n) mark(pluginRow(p), 'LSP call', lsp.n, lsp.firstTs);
  }
  for (const [k, e] of tally('hookCommands')) {
    for (const p of owners(plugins.filter((x) => (x.hookKeys || []).includes(k)))) mark(pluginRow(p), 'hook', e.n, e.firstTs);
  }
  for (const [ext, e] of tally('diagnostics')) {
    // A language server whose extension map could not be read claims only what no known map does.
    let cands = plugins.filter((x) => (x.exts || []).includes(ext));
    if (!cands.length) cands = plugins.filter((x) => /-lsp$/.test(x.name) && !(x.exts || []).length);
    for (const p of owners(cands)) mark(pluginRow(p), `diagnostics ${ext}`, e.n, e.firstTs);
  }
  for (const p of plugins) {
    const row = acc.plugins_.get(p.name);
    if (loadedHere.has(p.name) || (row && seen.has(row))) installRow(acc.plugins_, p.name, 'installed');
  }
  // A namespace no registry lists is scored here - in EVERY session that used it. Skipping a name
  // whose row already existed scored it only in the first session, so it never read above 1.
  const registered = new Set(plugins.map((p) => p.name));
  for (const [ns, e] of namespaced) if (!registered.has(ns)) mark(ensure(acc.plugins_, ns), 'namespaced skill/command', e.n, e.firstTs);
  for (const [ns, e] of nsPreload) if (!registered.has(ns)) mark(ensure(acc.plugins_, ns), 'preloaded skill', e.n, e.firstTs);

  for (const row of seen) row.sessionsUsed += 1;
}

const LAYER_LABEL = { skills: 'skills', agents: 'agents', rules: 'rules', plugins: 'plugins', mcps: 'MCP servers' };

export function finishInventoryUse(acc: InventoryAcc) {
  const shape = (row: UseRow): UseShape => ({
    name: row.name,
    source: row.source,
    used: row.used,
    how: Object.entries(row.how).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`),
    firstUse: row.firstTs,
    installedIn: row.installedIn,
    sessionsUsed: row.sessionsUsed,
    ofSessions: acc.sessions,
    ...(row.onDisk === undefined ? {} : { onDisk: row.onDisk }),
  });
  const layer = (map: Map<string, UseRow>): UseShape[] => [...map.values()].sort(byName).map(shape);
  // A run spanning several projects has several inventories; name them all when they are few and
  // say how many when they are not - the label is what tells a reader whether a denominator is
  // this project's or the stack catalog's.
  const srcLine = (set: Set<string>): string => {
    const list = [...set];
    if (!list.length) return 'none reachable on this machine';
    return list.length <= 3 ? list.join('; ') : `${list.length} inventories across the run: ${list.slice(0, 3).join('; ')}, …`;
  };
  return {
    source: {
      skills_agents_rules: srcLine(acc.sources),
      plugins: acc.plugins.source,
      mcps: srcLine(acc.mcpSources),
      sessions: acc.sessions,
      inventories: acc.sources.size,
    },
    vintage: acc.vintage,
    skills: layer(acc.skills),
    agents: layer(acc.agents),
    rules: layer(acc.rules),
    plugins: layer(acc.plugins_),
    mcps: layer(acc.mcps),
  };
}

// One split, two renderers - the text block and the markdown section can never disagree.
// A name is UNUSED only when something installed it: a skill this corpus never installed anywhere
// cannot be a non-use finding, and listing it as one is the exact mistake the per-session
// inventory exists to prevent.
export function inventoryLayers(invUse: InventoryUse) {
  const label = (r: UseShape): string => (r.installedIn && r.installedIn < r.ofSessions ? `${r.name} (installed in ${r.installedIn}/${r.ofSessions})` : r.name);
  return (['skills', 'agents', 'rules', 'plugins', 'mcps'] as const).map((key) => {
    const rows = invUse[key] || [];
    const installed = rows.filter((r) => r.installedIn > 0);
    return {
      key,
      label: LAYER_LABEL[key],
      used: rows.filter((r) => r.used === 'yes'),
      usedInstalled: rows.filter((r) => r.used === 'yes' && r.installedIn > 0).length,
      unused: rows.filter((r) => r.used === 'no' && r.installedIn > 0).map(label),
      notObservable: rows.filter((r) => r.used === 'not observable').map(label),
      observedOnly: rows.filter((r) => r.installedIn === 0 && r.used === 'yes').length,
      total: installed.length,
      onDisk: rows.some((r) => r.onDisk !== undefined) ? installed.filter((r) => r.onDisk).length : null,
      rows: rows.length,
    };
  });
}

// The count a file backs, beside the total, where a roster named items no file backs.
// `inParens` is true where the heading already sits inside a parenthesis, so the note reads ', 1 on disk' there and never nests.
export const onDiskNote = (L: { total: number; onDisk: number | null }, inParens = false): string => (L.onDisk !== null && L.onDisk < L.total ? (inParens ? `, ${L.onDisk} on disk` : ` (${L.onDisk} on disk)`) : '');
export const usedCell = (r: UseShape): string => (r.ofSessions > 1 ? `yes (${r.sessionsUsed}/${r.ofSessions})` : 'yes');
export const installedCell = (r: UseShape): string => (r.installedIn ? `${r.installedIn}/${r.ofSessions}` : '-');
