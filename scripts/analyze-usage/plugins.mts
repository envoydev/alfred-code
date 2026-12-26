// the plugin registry and its hook keys.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseJson } from '../install/json-file.mts';
import { pluginsRoot } from '../../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { HOOK_INTERPRETER_RE } from './constants.mts';
import { byName, loadAgentsDir } from './inventory-disk.mts';
import type { Attachment, Dict, InstallRecord, Inventory, McpInv, PluginReg, PluginRow } from './types.mts';

// A settings file, a registry or an `.mcp.json` a person may have saved with a BOM; a missing or unreadable one is `dflt`.
const readJsonOr = <T,>(f: string, dflt: T): T => { try { return parseJson(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const isDict = (v: unknown): v is Dict<unknown> => typeof v === 'object' && v !== null;
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
// A plugin hook's transcript row names it by its `command` - or by its `statusMessage`, which the
// harness writes into the same field when the hook has one (measured: `command: "Loading ponytail
// mode..."`). The spelling drifts between a release and the transcript (`node "${CLAUDE_PLUGIN_ROOT}
// /x.js"` declared, `${CLAUDE_PLUGIN_ROOT}/x.js` recorded by an older one), so both sides are
// compared without quotes, without a leading interpreter, and with `${VAR}` read as `$VAR`.
export function hookCommandKey(cmd: unknown): string {
  return String(cmd || '').replace(/["']/g, '').replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, '$$$1')
    .replace(/\s+/g, ' ').trim().replace(HOOK_INTERPRETER_RE, '');
}
// The hook a `hook_*` attachment ran, by its script's file name (`shell-guards.js`), else the row's own `hookName`.
export function hookFileOf(at: Attachment | null | undefined): string {
  const files = [...String((at && at.command) || '').matchAll(/([A-Za-z0-9._-]+\.(?:[cm]?js|sh|py|ps1))\b/g)];
  return files.length ? files[files.length - 1]?.[1] ?? '' : String((at && at.hookName) || '(unnamed hook)');
}
// A hook's stdout as the harness parsed it: one JSON object, or the object a line of text wraps.
export function hookJsonOf(text: unknown): { hookSpecificOutput?: { updatedInput?: unknown } } | null {
  const s = String(text || '').trim();
  if (!s.includes('{')) return null;
  try { return JSON.parse(s); } catch { /* text around it */ }
  try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; }
}

// What one install of a plugin declares, read the three ways Claude Code reads it: the plugin's own
// `plugin.json`, its entry in a marketplace manifest (the one its root ships - every stack entry
// shares the repo root - and the one its marketplace was cloned to, where the official `*-lsp`
// entries keep their `lspServers`), and the default files in its root. `hooks` and `lspServers`
// are each an inline object, a path, or a list of either
// (https://code.claude.com/docs/en/plugins-reference, 'Component path forms'). MCP servers are not
// read here at all: a plugin server's tools carry the plugin's name (`mcp__plugin_<p>_<s>__*`), which
// is the whole attribution - matching DECLARED server names instead read only `<root>/.mcp.json`,
// so every inline server (navigation, documentation, memory, the browser engines) scored never used, and
// it credited a bare registration of the same server name to the plugin.
function pluginDeclarations(root: string, name: string, marketDir: string | null | undefined): { hookKeys: Set<string>; exts: Set<string> } {
  const out = { hookKeys: new Set<string>(), exts: new Set<string>() };
  const entryIn = (mkFile: string): Dict<unknown> | null => ((readJsonOr<{ plugins?: (Dict<unknown> | null)[] } | null>(mkFile, {}) || {}).plugins || []).find((x) => x && x.name === name) ?? null;
  const manifests: (Dict<unknown> | null)[] = [readJsonOr<Dict<unknown> | null>(path.join(root, '.claude-plugin', 'plugin.json'), null), entryIn(path.join(root, '.claude-plugin', 'marketplace.json'))];
  if (marketDir) manifests.push(entryIn(path.join(marketDir, '.claude-plugin', 'marketplace.json')));
  // A file config may wrap its map (`{ "hooks": {...} }`, `{ "mcpServers": {...} }`); inline, it is the map.
  const configs = (v: unknown, key: string): Dict<unknown>[] => {
    if (Array.isArray(v)) return v.flatMap((x: unknown) => configs(x, key));
    const o: unknown = typeof v === 'string' ? readJsonOr<unknown>(path.join(root, v), null) : v;
    if (!isDict(o)) return [];
    const inner = o[key];
    return [isDict(inner) ? inner : o];
  };
  const of = (key: string, dflt: string): Dict<unknown>[] => [...manifests.flatMap((m) => (m ? configs(m[key], key) : [])), ...configs(dflt, key)];
  for (const map of of('hooks', 'hooks/hooks.json')) {
    for (const groups of Object.values(map)) for (const g of listOf(groups)) {
      for (const h of isDict(g) ? listOf(g.hooks) : []) {
        if (isDict(h) && h.command) out.hookKeys.add(hookCommandKey([h.command, ...listOf(h.args)].join(' ')));
        if (isDict(h) && h.statusMessage) out.hookKeys.add(hookCommandKey(h.statusMessage));
      }
    }
  }
  for (const map of of('lspServers', '.lsp.json')) {
    for (const srv of Object.values(map)) for (const ext of Object.keys((isDict(srv) && srv.extensionToLanguage) || {})) out.exts.add(ext);
  }
  return out;
}

// installed_plugins.json keys are `<plugin>@<marketplace>`; each value is the per-scope install
// records - `scope`, a `projectPath` for a project- or local-scope one, `installedAt`, and the
// `installPath` its agents, hooks and language servers are read from. The records are
// KEPT, because a plugin is installed in a session only where one of them reaches it: counting
// every registry plugin in every session reported `installed in 532/532` for a plugin one project
// had. The config dir (the registry's grandparent, when it sits in `plugins/`) gives the user
// settings and the marketplace list beside it.
export function loadPlugins(explicit: string | null | undefined): PluginReg {
  // Each candidate carries the config dir its user settings sit in: the registry sits in the plugins root, which
  // CLAUDE_CODE_PLUGIN_CACHE_DIR moves away from the config dir (plugins-root.mts); a registry handed in names it by place.
  const cands: { f: string; configDir: string | null }[] = [];
  if (explicit) cands.push({ f: explicit, configDir: path.basename(path.dirname(explicit)) === 'plugins' ? path.dirname(path.dirname(explicit)) : null });
  else {
    const home = path.join(os.homedir(), '.claude');
    for (const cfg of process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR, home] : [home]) {
      const f = path.join(pluginsRoot(process.env, cfg), 'installed_plugins.json');
      if (!cands.some((c) => c.f === f)) cands.push({ f, configDir: cfg });
    }
  }
  for (const { f, configDir } of cands) {
    const j = readJsonOr<{ plugins?: Dict<InstallRecord[]> } | null>(f, null);
    if (!j) continue;
    const markets = readJsonOr<Dict<{ installLocation?: string } | null>>(path.join(path.dirname(f), 'known_marketplaces.json'), {}) || {};
    const byPlugin = new Map<string, PluginRow>();
    for (const [key, recs] of Object.entries(j.plugins || {})) {
      const [name = '', market] = key.split('@');
      const e: PluginRow = byPlugin.get(name) || { name, agents: [], hookKeys: [], exts: [], records: [] };
      const marketDir = market && markets[market] && markets[market]?.installLocation;
      for (const r of Array.isArray(recs) ? recs : []) {
        if (!r || typeof r !== 'object') continue;
        e.records.push({ key, scope: r.scope || null, projectPath: r.projectPath || null, installedAt: r.installedAt || null });
        const root = r.installPath;
        if (!root) continue;
        for (const a of loadAgentsDir(path.join(root, 'agents'))) if (!e.agents.includes(a.name)) e.agents.push(a.name);
        const d = pluginDeclarations(root, name, marketDir);
        const pairs: [string[], Set<string>][] = [[e.hookKeys, d.hookKeys], [e.exts, d.exts]];
        for (const [list, set] of pairs) for (const x of set) if (!list.includes(x)) list.push(x);
      }
      byPlugin.set(name, e);
    }
    return { list: [...byPlugin.values()].sort(byName), source: f, configDir, settings: new Map() };
  }
  return { list: null, source: 'unknown', configDir: null, settings: new Map() };
}

// One spelling per path, so a registry and a transcript written on the same machine compare equal.
export function samePath(a: unknown, b: unknown): boolean {
  const norm = (p: unknown): string => {
    const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[A-Za-z]:\//.test(s) ? s.toLowerCase() : s;
  };
  return !!a && !!b && norm(a) === norm(b);
}

// The enable a session saw: `enabledPlugins` in the project's `settings.local.json`, then its
// `settings.json`, then the user settings - the first file that names the plugin decides. Read NOW,
// not as it stood when the session ran; a plugin no reachable file names counts as enabled, because
// a registry copied off another machine travels without the settings that would say otherwise.
function pluginEnabled(reg: PluginReg, key: string, cwd: string | null | undefined): boolean {
  const files = cwd ? [path.join(cwd, '.claude', 'settings.local.json'), path.join(cwd, '.claude', 'settings.json')] : [];
  if (reg.configDir) files.push(path.join(reg.configDir, 'settings.json'));
  for (const f of files) {
    if (!reg.settings.has(f)) {
      const s = readJsonOr<{ enabledPlugins?: Dict<unknown> } | null>(f, null);
      reg.settings.set(f, s && s.enabledPlugins && typeof s.enabledPlugins === 'object' ? s.enabledPlugins : null);
    }
    const on = reg.settings.get(f);
    if (on && Object.prototype.hasOwnProperty.call(on, key)) return on[key] !== false;
  }
  return true;
}

// A record reaches a session when its scope covers the session's cwd (user scope covers every one,
// a project or local one only its own `projectPath` - exact, since that is the directory the
// install ran in and the one whose settings file enables it), it existed before the session ended,
// and the settings chain does not switch it off.
export function pluginReaches(reg: PluginReg, p: PluginRow, session: { lastTs: string | null; cwd: string | null }): boolean {
  return (p.records || []).some((r) => {
    if (r.installedAt && session.lastTs && session.lastTs < r.installedAt) return false;
    const projectScoped = !!r.projectPath || r.scope === 'project' || r.scope === 'local';
    if (projectScoped && !samePath(r.projectPath, session.cwd)) return false;
    return pluginEnabled(reg, r.key, session.cwd);
  });
}

// `.mcp.json` sits beside `.claude` at the project root. Only a PROJECT inventory has one that
// means anything - the catalog fallback would read this repo's own file and call it the install.
export function loadMcpInventory(inv: Inventory | null): McpInv {
  if (!inv || inv.kind !== 'project' || !inv.dir) return { names: null, source: 'the servers seen in tool names' };
  const f = path.join(path.dirname(inv.dir), '.mcp.json');
  try {
    const j: { mcpServers?: Dict<unknown> } = parseJson(fs.readFileSync(f, 'utf8'));
    return { names: Object.keys(j.mcpServers || {}).sort(), source: f };
  } catch { return { names: null, source: 'the servers seen in tool names' }; }
}
