// the installed skills, agents, rules and plugin layers read off disk, and the session file walk.

import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from '../install/json-file.mts';
import { loadManifest } from '../install/manifest.mts';
import { stampFile, BRAND } from '../install/brand.mts';
import { pluginsRoot } from '../../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { pathKey } from '../../stack/hooks/layout.mts';
import { rulesFor } from '../../stack/hooks/rules-session-command.mts';
import { pathsOf } from '../../stack/hooks/rules-session-read.mts';
import type { UsageScope } from '../usage-scope.mts';
import { BUNDLE_DIRS, HEAD_BYTES, HEAD_STEP, LEDGER_FILE_RE, NON_SESSION_DIRS, SESSION_WALK_DEPTH } from './constants.mts';
import { parseFrontmatter } from './text.mts';
import type { AgentItem, Dict, DirEntry, Inventory, PluginEntry, PluginLayers, RuleItem, SkillItem, Stamp, Stats } from './types.mts';
import { readTextOrEmpty } from '../core/disk-reads.mts';

const REPO_ROOT = path.join(import.meta.dirname, '..', '..');
const CATALOG_DIR = path.join(REPO_ROOT, 'stack');

// A stack item's name as the inventory keys it: the house plugin scope stripped (`alfred-code:task-solve`), and an
// old name a release renamed read as its new one (manifest `renamed`).
let houseRenamed: Record<string, string> | null = null;
export function houseBare(name: unknown): string {
  if (!houseRenamed) { const { renamed } = loadManifest(REPO_ROOT); houseRenamed = { ...renamed.skills, ...renamed.agents }; }
  const bare = String(name || '').replace(new RegExp(`^${BRAND.core}(?:-[a-z0-9-]+)?:`), '');
  return Object.hasOwn(houseRenamed, bare) ? houseRenamed[bare] ?? bare : bare;
}

// A link (a store item linked into .claude) reads as what it points at; a dangling one as neither a folder nor a file.
function dirEntries(dir: string): DirEntry[] {
  const follow = (e: fs.Dirent): DirEntry => { let st: fs.Stats | null = null; try { st = fs.statSync(path.join(dir, e.name)); } catch { /* dangling */ } return { name: e.name, isDirectory: () => Boolean(st && st.isDirectory()), isFile: () => Boolean(st && st.isFile()) }; };
  try { return fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isSymbolicLink() ? follow(e) : e)); } catch { return []; }
}
export const byName = (a: { name: unknown }, b: { name: unknown }): number => String(a.name).localeCompare(String(b.name));

// A skill is a DIRECTORY carrying SKILL.md (both the catalog and an installed `.claude/skills`
// use that shape); a loose `.md` beside them is read too, so a hand-rolled install still lists.
function loadSkillsDir(dir: string): SkillItem[] {
  const out: SkillItem[] = [];
  for (const e of dirEntries(dir)) {
    if (e.isDirectory()) {
      const f = path.join(dir, e.name, 'SKILL.md');
      if (fs.existsSync(f)) out.push({ name: e.name, file: f });
    } else if (e.isFile() && /\.md$/.test(e.name) && e.name !== 'README.md') {
      out.push({ name: e.name.replace(/\.md$/, ''), file: path.join(dir, e.name) });
    }
  }
  return out.sort(byName);
}

// An agent's `skills:` frontmatter is the PRELOAD list - those skills enter the seat's context on
// dispatch without a Skill call of their own, so a skill can be paid for in full and show zero
// calls. That is a different column, never the same one.
export function loadAgentsDir(dir: string): AgentItem[] {
  const out: AgentItem[] = [];
  for (const e of dirEntries(dir)) {
    // An installed seat is a folder `<name>/<name>.md` (scripts/install/links.mts); a flat `<name>.md` is the catalog's and an older install's.
    const flat = e.isFile() && /\.md$/.test(e.name);
    const file = flat ? path.join(dir, e.name) : path.join(dir, e.name, `${e.name}.md`);
    if (!flat && !(e.isDirectory() && fs.existsSync(file))) continue;
    const fm = parseFrontmatter(readTextOrEmpty(file));
    out.push({ name: String(fm.name || e.name.replace(/\.md$/, '')), file, skills: Array.isArray(fm.skills) ? fm.skills : [] });
  }
  return out.sort(byName);
}

// A rule with no `paths:` is always-on: it is in every prompt of every session, so 'used' is not a
// question a transcript can answer. Say that rather than scoring it 0.
function loadRulesDir(dir: string): RuleItem[] {
  const out: RuleItem[] = [];
  for (const e of dirEntries(dir)) {
    if (!e.isFile() || !/\.md$/.test(e.name)) continue;
    const file = path.join(dir, e.name);
    const globs = pathsOf(readTextOrEmpty(file));
    out.push({ name: e.name, file, globs, alwaysOn: globs.length === 0 });
  }
  return out.sort(byName);
}
// Every session transcript under a folder. The walk is recursive, because a collected corpus nests
// `<corpus>/<project>/<session-id>/<session-id>.jsonl`, and it leaves out what is NOT a session: a dispatched seat's own
// transcript, whose cost its parent already counts, and the ledger families, JSONL of the same shape (measured on the
// local corpus: 313 real transcripts against 345 ledger files).
export function findSessionFiles(root: string, depth = 0, out: string[] = []): string[] {
  const entries = dirEntries(root);
  const collected = entries.some((e) => e.isFile() && e.name === 'collected.json');
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) {
      if (NON_SESSION_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      if (collected && BUNDLE_DIRS.has(e.name)) continue;
      if (depth < SESSION_WALK_DEPTH) findSessionFiles(full, depth + 1, out);
    } else if (e.isFile() && e.name.endsWith('.jsonl') && !LEDGER_FILE_RE.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}
// W2: the folder a session was started in - the `cwd` of its first row carrying one, read from the first MB alone (a
// line that ends past it is not read), else null. Never throws. 3.12 #9: read in 64 KB steps, each whole line parsed as
// it arrives, so a transcript whose first rows are short costs one small read; only a longer row grows what is held.
export function startFolderOf(file: string): string | null {
  const cwdOf = (l: string): string | null => { try { const row = JSON.parse(l); return row && typeof row.cwd === 'string' && row.cwd ? row.cwd : null; } catch { return null; } };
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const step = Buffer.alloc(HEAD_STEP);
    let held = Buffer.alloc(0);
    for (let pos = 0; pos <= HEAD_BYTES;) {
      const n = fs.readSync(fd, step, 0, Math.min(HEAD_STEP, HEAD_BYTES + 1 - pos), pos);
      if (n === 0) return cwdOf(held.toString('utf8'));
      pos += n;
      held = Buffer.concat([held, step.subarray(0, n)]);
      for (let nl = held.indexOf(10); nl >= 0; nl = held.indexOf(10)) {
        const cwd = cwdOf(held.subarray(0, nl).toString('utf8'));
        if (cwd) return cwd;
        held = held.subarray(nl + 1);
      }
    }
  } catch { /* missing or unreadable */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  return null;
}
// Each transcript of the scope's folders, read once, to the member it was started in (by layout.pathKey); one started
// elsewhere counts in `other`; one with no start folder goes to the first member, by rel, whose folder holds it.
export function sessionsOf(scope: UsageScope): { members: { rel: string; root: string; files: string[] }[]; other: number } {
  const members = scope.projects.map((p) => ({ rel: p.rel, root: p.root, files: [] as string[], key: pathKey(p.root), dirs: p.dirs.map((d) => pathKey(d)) }));
  const seen = new Set<string>();
  let other = 0;
  for (const dir of scope.projects.flatMap((p) => p.dirs)) for (const f of findSessionFiles(dir).sort()) {
    if (seen.has(f)) continue;
    seen.add(f);
    const start = startFolderOf(f);
    const own = start ? members.find((m) => m.key === pathKey(start))
      : [...members].sort((a, b) => (a.rel < b.rel ? -1 : 1)).find((m) => m.dirs.includes(pathKey(dir)));
    if (own) own.files.push(f); else other++;
  }
  return { members: members.map(({ rel, root, files }) => ({ rel, root, files })), other };
}

// The install's own vintage, from the stamp every installer run writes. A directory whose stamp
// POSTDATES the session is not the set that session had: measured, a session that ran with NO
// `.claude` at all (`test -d .claude` -> no, in its own transcript) was reported as 44 skills /
// 22 agents / 15 rules installed, because a later install on the same path was read back as if it
// had been there. Two more bundles carried a rule and an MCP name the session's own listing did
// not have.
function readInstallStamp(claudeDir: string): Stamp | null {
  return readStampFile(stampFile(claudeDir).read);
}
// The same read of one stamp FILE: a bundle's `context/alfred-code.stamp`, which the collector copied at collect time.
function readStampFile(file: string | null): Stamp | null {
  let txt: string;
  if (file == null) return null;
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const val = (k: string): string | null => { const m = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(txt); return m ? (m[1] ?? '').trim() : null; };
  return { version: val('version'), sha: val('sha'), installed: val('installed'), file };
}

// The entry's OWN item lists, from the plugin's own manifest at its root when it names the plugin (the core since the
// catalog left its repo, 2026-11-14), else from a marketplace manifest shipped there (an older core). Null when the root
// carries neither (a plugin with no lists of its own), so the caller scans.
function pluginEntryItems(root: string, plugin: string): { skills: SkillItem[]; agents: AgentItem[] } | null {
  let entry: PluginEntry | undefined;
  try {
    const own: PluginEntry | null = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
    if (own && own.name === plugin && (own.skills || own.agents || own.commands)) entry = own;
  } catch { /* none of its own: the marketplace manifest below */ }
  if (!entry) try {
    const mk: { plugins?: (PluginEntry | null)[] } = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
    entry = (mk.plugins || []).find((x) => x && x.name === plugin) ?? undefined;
  } catch { return null; }
  if (!entry) return null;
  const abs = (rel: unknown): string => path.join(root, String(rel).replace(/^\.\//, ''));
  const skills: SkillItem[] = [];
  for (const rel of entry.skills || []) {
    const file = path.join(abs(rel), 'SKILL.md');
    if (fs.existsSync(file)) skills.push({ name: path.basename(abs(rel)), file });
  }
  const agents: AgentItem[] = [];
  for (const rel of entry.agents || []) {
    const file = abs(rel);
    const fm = parseFrontmatter(readTextOrEmpty(file));
    agents.push({ name: String(fm.name || path.basename(file).replace(/\.md$/, '')), file, skills: Array.isArray(fm.skills) ? fm.skills : [] });
  }
  return { skills: skills.sort(byName), agents: agents.sort(byName) };
}

// The install's skills and agents have TWO homes: copied under `.claude/`, or served by the
// enabled plugins. Reading only the directory reported a plugin-native install as '1 skill, 1
// agent installed' and scored every unused-but-paid-for row against a set the session never had.
// The cache is the same layout every Claude Code install uses; when it is not readable (a bundle
// analysed on another machine) the directory stands alone and the `why` line says so.
export function loadPluginLayers(claudeDir: string): PluginLayers {
  const out: PluginLayers = { skills: [], agents: [], from: [] };
  let enabled: string[] = [];
  try
  {
    const s: { enabledPlugins?: Dict<unknown> } = parseJson(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
    enabled = Object.keys(s.enabledPlugins || {}).filter((k) => (s.enabledPlugins || {})[k] !== false);
  }
  catch { return out; }
  // The cache sits under the plugins root, which CLAUDE_CODE_PLUGIN_CACHE_DIR moves (plugins-root.mts).
  const plugins = pluginsRoot(process.env, process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME || process.env.USERPROFILE || '', '.claude'));
  for (const id of enabled) {
    const [plugin, market] = String(id).split('@');
    if (!plugin || !market) continue;
    const base = path.join(plugins, 'cache', market, plugin);
    for (const e of dirEntries(base)) {
      if (!e.isDirectory()) continue;
      const root = path.join(base, e.name);
      // A plugin that SHARES a repo root with its siblings has the whole repo in its cache, so a
      // directory scan credits it with every sibling's items - and a hooks-only entry with all of
      // them. The marketplace manifest in that root lists what the entry actually ships, so it
      // wins; the scan is the fallback for a plugin with a root of its own.
      const listed = pluginEntryItems(root, plugin);
      const sk = listed ? listed.skills : [...loadSkillsDir(path.join(root, 'stack', 'skills')), ...loadSkillsDir(path.join(root, 'skills'))];
      const ag = listed ? listed.agents : [...loadAgentsDir(path.join(root, 'stack', 'agents')), ...loadAgentsDir(path.join(root, 'agents'))];
      if (!sk.length && !ag.length) continue;
      out.skills.push(...sk);
      out.agents.push(...ag);
      out.from.push(id);
    }
  }
  const dedupe = <T extends { name: string }>(rows: T[]): T[] => [...new Map(rows.map((r): [string, T] => [r.name, r])).values()].sort(byName);
  out.skills = dedupe(out.skills);
  out.agents = dedupe(out.agents);
  out.from = [...new Set(out.from)].sort();
  return out;
}

// A stamp written between the session's first and last rows: the session's own update (or one beside it) wrote it,
// so rows before it ran on the prior install (audit 2026-10-10, 5e550061: a mid-session update read as 'installed
// before this session ran'). Compared as instants - a stamp carries no milliseconds, a transcript row does.
export function installedDuring(installed: string | null, firstTs: string | null | undefined, lastTs: string | null | undefined): boolean {
  const [i, a, b] = [Date.parse(installed ?? ''), Date.parse(firstTs ?? ''), Date.parse(lastTs ?? '')];
  return Number.isFinite(i) && Number.isFinite(a) && Number.isFinite(b) && a < i && i <= b;
}
// Whether a bundle folder carries the stamp copy the collector took.
export const hasStampCopy = (bundleDir: string): boolean => fs.existsSync(path.join(bundleDir, 'context', BRAND.stamp));
// `bundleDir` holds the transcript: when no stamp is reachable on this machine (the project is gone, or the bundle was
// analysed elsewhere), the copy the collector took into `<bundleDir>/context/` stands in, labelled as read at collect time.
export function resolveInventory(explicitDir: string | null | undefined, cwd: string | null | undefined, sessionLastTs: string | null | undefined, sessionFirstTs: string | null | undefined, bundleDir: string | null | undefined): Inventory {
  const copy = bundleDir ? readStampFile(path.join(bundleDir, 'context', BRAND.stamp)) : null;
  const stampOf = (d: string): Stamp | null => readInstallStamp(d) || (copy && { ...copy, fromBundle: true });
  const inv = inventoryOnDisk(explicitDir, cwd, sessionLastTs, sessionFirstTs, stampOf);
  if (!inv.stamp && copy) inv.stamp = { ...copy, fromBundle: true };
  if (inv.stamp && inv.stamp.fromBundle) inv.why += "; stamp from the bundle's context/ copy, read at collect time";
  return inv;
}
// W2: the rules a joined child is sent from the projects above it (rules-session.js rulesFor - its ignores and picks
// applied), as loadRulesDir rows; the project's own store and native rules of the same name sit over them. No loader: none.
function chainRules(project: string): RuleItem[] {
  try {
    const got = rulesFor(project);
    return [...got.always, ...got.scoped].filter((r) => pathKey(r.root) !== pathKey(project))
      .map((r) => ({ name: `${r.name}.md`, file: r.file, globs: r.globs, alwaysOn: r.globs.length === 0 }));
  } catch { return []; }
}
// The transcript's `cwd` is the path on the machine that RAN the session - usually not this one, which is why the catalog
// fallback exists and why it says so in its own label.
function inventoryOnDisk(explicitDir: string | null | undefined, cwd: string | null | undefined, sessionLastTs: string | null | undefined, sessionFirstTs: string | null | undefined, stampOf: (d: string) => Stamp | null): Inventory {
  const tryDir = (d: string | null | undefined, kind: string, why: string): Inventory | null => {
    if (!d) return null;
    const plug = loadPluginLayers(d);
    const merge = <T extends { name: string }>(dirRows: T[], plugRows: T[]): T[] => [...new Map([...plugRows, ...dirRows].map((r): [string, T] => [r.name, r])).values()].sort(byName);
    const skills = merge(loadSkillsDir(path.join(d, 'skills')), plug.skills);
    const agents = merge(loadAgentsDir(path.join(d, 'agents')), plug.agents);
    // The rule loader's store beside the native folder, a native file of the same name winning (it is what loads).
    const store = path.basename(d) === '.claude' ? loadRulesDir(path.join(path.dirname(d), '.alfred', 'stack', 'rules')) : [];
    const chained = path.basename(d) === '.claude' ? chainRules(path.dirname(d)) : [];
    const rules = [...new Map([...chained, ...store, ...loadRulesDir(path.join(d, 'rules'))].map((r): [string, RuleItem] => [r.name, r])).values()].sort(byName);
    if (!skills.length && !agents.length && !rules.length) return null;
    const note = plug.from.length ? ` (${plug.skills.length} skill(s) and ${plug.agents.length} agent(s) served by ${plug.from.join(', ')})` : '';
    // The cwd branch below REWRITES `why` from the stamp, so the note travels as its own field and
    // is appended at the end - an earlier draft put it in `why` and the stamp line silently ate it.
    return { dir: d, kind, why, skills, agents, rules, plugins: plug.from, pluginNote: note };
  };
  const withNote = <T extends Inventory | null>(inv: T): T => { if (inv && inv.pluginNote) inv.why += inv.pluginNote; return inv; };
  if (explicitDir) {
    // Named by the caller: they said which install this bundle belongs to, so it is not guessed at.
    const inv = tryDir(explicitDir, 'project', `project ${explicitDir}`);
    if (inv) inv.stamp = stampOf(explicitDir);
    return withNote(inv)
      || { dir: explicitDir, kind: 'project', why: `project ${explicitDir} (no skills/, agents/ or rules/ under it)`, skills: [], agents: [], rules: [] };
  }
  if (cwd) {
    const d = path.join(String(cwd).replace(/\\/g, '/'), '.claude');
    const inv = fs.existsSync(d) ? tryDir(d, 'project', `project ${d} (the transcript's own cwd)`) : null;
    if (inv) {
      const stamp = stampOf(d);
      inv.stamp = stamp;
      // Only a stamp that PREDATES the session makes the directory the session's own set.
      if (stamp && stamp.installed && sessionLastTs && stamp.installed > sessionLastTs) {
        inv.drifted = true;
        inv.why = `project ${d} - INSTALLED ${stamp.installed} (v${stamp.version || '?'}), AFTER this session's last row ${sessionLastTs}: read at analysis time, not the set the session had`;
      } else if (stamp && installedDuring(stamp.installed, sessionFirstTs, sessionLastTs)) {
        inv.why = `project ${d} (the transcript's own cwd) - INSTALLED DURING this session at ${stamp.installed} (v${stamp.version || '?'}): rows before it ran on the prior install`;
      } else if (!stamp) {
        inv.why = `project ${d} (the transcript's own cwd; no alfred-code.stamp - install vintage unknown, the directory is read at ANALYSIS time)`;
      } else {
        inv.why = `project ${d} (the transcript's own cwd; installed ${stamp.installed || '?'} v${stamp.version || '?'}, before this session ran)`;
      }
      return withNote(inv);
    }
  }
  return withNote(tryDir(CATALOG_DIR, 'catalog', 'catalog (installed set unknown)'))
    || { dir: null, kind: 'none', why: 'none reachable on this machine', skills: [], agents: [], rules: [] };
}

// The session's OWN roster wins over any directory for skills and agents: the harness told this
// session what it had (`skill_listing.names`, `agent_listing_delta.addedTypes`) and that record is
// in the transcript, dated. A name the roster lists and the disk does not is installed all the
// same - only the name is needed to score use; a name on disk the roster never listed was not
// there at the time, and reporting it 'installed and never used' is exactly the drift.
export function applySessionRoster(inv: Inventory, main: Stats, registered: ReadonlySet<string>): Inventory {
  const skills = main.availableSkills, agents = main.availableAgents;
  if ((!skills || !skills.length) && (!agents || !agents.length)) return inv;
  const out = { ...inv };
  const from: string[] = [];
  // The roster spells a plugin item with its scope (`alfred-code:aspnet-verifier`) or under an older release's name
  // (a pre-2.2.0 spelling), while every use is keyed through houseBare - so a dispatched seat read unused beside its own
  // 'observed' row, and its preloads read as slash commands (audit 2026-10-10 C06: 5e550040, 5e550059, 5e550070).
  // Both sides go through the one function, once.
  // A roster name `<p>:<n>` folds into `<n>` when a file backs `<n>` and `<p>` names no registered plugin: it is a copy
  // under a folder's name (a nested project's own listing), not another item, so the total stays the true inventory.
  const canon = (names: Iterable<string>, onDisk: ReadonlyMap<string, unknown>): string[] => [...new Set([...names].map((raw) => {
    const bare = houseBare(raw), at = bare.indexOf(':');
    return at > 0 && !registered.has(bare.slice(0, at)) && onDisk.has(bare.slice(at + 1)) ? bare.slice(at + 1) : bare;
  }))];
  if (skills && skills.length) {
    const onDisk = new Map(inv.skills.map((x): [string, SkillItem] => [x.name, x]));
    const names = canon(skills, onDisk);
    out.skills = names.map((n): SkillItem => onDisk.get(n) || { name: n, file: null }).sort(byName);
    from.push(`${names.length} skills`);
  }
  if (agents && agents.length) {
    const onDisk = new Map(inv.agents.map((x): [string, AgentItem] => [x.name, x]));
    const names = canon(agents, onDisk);
    out.agents = names.map((n): AgentItem => onDisk.get(n) || { name: n, file: null, skills: [] }).sort(byName);
    from.push(`${names.length} agent types`);
  }
  out.why = `${from.join(' and ')} from the session's own roster (the harness's skill / agent listing in this transcript), the rest from ${inv.why}`;
  return out;
}
// The always-on rules the session was GIVEN (its `instructions` attachment) join the disk's rules, so a rule since
// renamed or removed is still in the session's inventory (5e550034: seven `baseline-*` rules invisible).
export function applySessionRules(inv: Inventory, main: Stats): Inventory {
  const files = main.instructionFiles || [];
  const given = files.map((f) => (/\/\.claude\/rules\/(.+\.md)$/.exec(f.path) || [])[1]).filter((n): n is string => Boolean(n));
  if (!given.length) return inv;
  const have = new Set(inv.rules.map((r) => r.name));
  const extra = given.filter((n) => !have.has(n)).map((n): RuleItem => ({ name: n, file: null, globs: [], alwaysOn: true, fromSession: true }));
  if (!extra.length) return inv;
  return { ...inv, rules: [...inv.rules, ...extra].sort(byName), why: `${inv.why}; ${extra.length} always-on rule(s) from the session's own instructions record` };
}
