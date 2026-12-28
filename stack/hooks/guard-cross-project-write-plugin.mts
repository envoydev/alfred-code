// guard-cross-project-write-plugin.mts - the plugin, the memory and the record blocks: the plugin trees and the folder the plugin owns, the task card and transcript record, the seat refusal and the stale local copy.
// Every value it reads is a field of the per-run cell (guard-cross-project-write-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import path from 'node:path';
import { fold, layout } from './guard-cross-project-write-base.mts';
import { untrackedLocal, writesContent } from './guard-cross-project-write-helpers.mts';
import { blockCall } from './guard-cross-project-write-reads.mts';
import { holdsGit, inside, memberMemory, memoryOf, ownMemory, realish, sameRepoWorktree, sessionScratchAllowed, workspaceTop } from './guard-cross-project-write-roots.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { MemberMemory } from './guard-cross-project-write-types.mts';

export function memoryBlock(what: string, shown: string, hit: MemberMemory, verb?: string) {
  global.BLOCK_DETAIL = { branch: 'ancestor-memory' };
  const { own } = memoryOf();
  const mine = own.length === 1 ? `This project's own memory is ${own[0]}.`
    : own.length ? `This project's own memory: ${own.join(', ')}.` : 'This project has no memory folder of its own yet.';
  const text = `Blocked: ${what} targets '${shown}', the memory of ${hit.root} - a workspace member's memory is read-only from a\n` +
    `project below it. ${mine} A note that member should keep is written from its own session.`;
  // A discard there is a security act (the user's ruling of 2026-12-21); a note written into it is not.
  if (writesContent(what, verb)) blockCall(guardCrossProjectWriteState.payload, 'routine', text);
  else blockCall(guardCrossProjectWriteState.payload, 'critical', text);
}
const PLUGIN_STATE = 'data';
const CLAUDE_OWNED = new Set(['cache', 'marketplaces', 'data', 'store', 'synced', 'repos', '.trash'].map(fold));
function pluginsOwnFolder(tree: string, t: string): boolean {
  if (!inside(t, tree) || fold(t) === fold(tree)) return false;
  const first = t.slice(tree.length).split(path.sep).filter(Boolean)[0] || '';
  const name = fold(first);
  if (!name || CLAUDE_OWNED.has(name) || name === fold(guardCrossProjectWriteState.CORE_NAME)) return false;
  if (!guardCrossProjectWriteState.installedNames.has(tree)) {
    const names = new Set<string>();
    try {
      const reg = JSON.parse(fs.readFileSync(path.join(tree, 'installed_plugins.json'), 'utf8'));
      const plugins = reg && reg.plugins && typeof reg.plugins === 'object' && !Array.isArray(reg.plugins) ? reg.plugins : {};
      for (const id of Object.keys(plugins)) if (id.includes('@')) names.add(fold(id.slice(0, id.indexOf('@'))));
    } catch { /* no readable registry: no plugin's folder passes */ }
    guardCrossProjectWriteState.installedNames.set(tree, names);
  }
  return (guardCrossProjectWriteState.installedNames.get(tree) as Set<string>).has(name);
}
// The carved tree `t` (realish) lies in, or null.
export function pluginTree(t: string): string | null {
  for (const p of guardCrossProjectWriteState.PLUGIN_TREES) if (inside(t, p) && !inside(t, path.join(p, PLUGIN_STATE))) return pluginsOwnFolder(p, t) ? null : p;
  if (guardCrossProjectWriteState.spacePrefix && fold(t).startsWith(fold(guardCrossProjectWriteState.spacePrefix))) {
    const [name, seg, sub] = t.slice(guardCrossProjectWriteState.spacePrefix.length).split(path.sep);
    const tree = guardCrossProjectWriteState.spacePrefix + name + path.sep + seg;
    if (name && seg && fold(seg) === fold('plugins') && !(sub && fold(sub) === fold(PLUGIN_STATE))) return pluginsOwnFolder(tree, t) ? null : tree;
  }
  if (guardCrossProjectWriteState.PLUGIN_ROOT && inside(t, guardCrossProjectWriteState.PLUGIN_ROOT)) return guardCrossProjectWriteState.PLUGIN_ROOT;
  return null;
}
// The carved tree a REMOVAL of `t` takes with it: `t` holds one (`rm -rf ~/.claude`, `rm -rf ~/.claude-work`, a folder
// above every `~/.claude-<name>`), or lies in one.
function pluginTreeRemoved(t: string): string | null {
  // only a tree that exists: a home with no plugins folder holds no plugin code to lose
  const held = [...guardCrossProjectWriteState.PLUGIN_TREES, ...(guardCrossProjectWriteState.PLUGIN_ROOT ? [guardCrossProjectWriteState.PLUGIN_ROOT] : [])].find((p) => inside(p, t) && fs.existsSync(p));
  if (held) return held;
  if (guardCrossProjectWriteState.spacePrefix) {
    const ft = fold(t);
    const fp = fold(guardCrossProjectWriteState.spacePrefix);
    // `t` is a `~/.claude-<name>` folder itself, or a folder holding them all
    const name = ft.startsWith(fp) ? t.slice(guardCrossProjectWriteState.spacePrefix.length) : null;
    if (name && !name.includes(path.sep) && fs.existsSync(path.join(t, 'plugins'))) return guardCrossProjectWriteState.spacePrefix + name + path.sep + 'plugins';
    if (fp.startsWith(fold(t.endsWith(path.sep) ? t : t + path.sep))) {
      // a folder above them all: the first `~/.claude-<name>/plugins` that exists
      let names: string[] = [];
      try { names = fs.readdirSync(path.dirname(guardCrossProjectWriteState.spacePrefix)); } catch { names = []; }
      const base = path.basename(guardCrossProjectWriteState.spacePrefix);
      const hit = names.find((n) => n.startsWith(base) && n.length > base.length && fs.existsSync(path.join(path.dirname(guardCrossProjectWriteState.spacePrefix as string), n, 'plugins')));
      if (hit) return path.join(path.dirname(guardCrossProjectWriteState.spacePrefix), hit, 'plugins');
    }
  }
  return pluginTree(t);
}
// Whether the user's own allowances open `t` inside a carved tree.
const pluginOpened = (t: string, tree: string): boolean => guardCrossProjectWriteState.OWN_ALLOW.some((d) => inside(t, d) && inside(d, tree));
export function allowed(target: string): boolean {
  const t = realish(target);
  if (inside(t, guardCrossProjectWriteState.ROOT)) return true;
  if (guardCrossProjectWriteState.PLUGIN_ONLY) { const carved = pluginTree(t); return !carved || pluginOpened(t, carved); }
  if (memberMemory(t)) return false;
  const tree = pluginTree(t);
  if (tree) return pluginOpened(t, tree);
  if (ownMemory(t)) return true;
  const top = workspaceTop();
  if (top && inside(t, top)) return true; // anywhere in the session's workspace
  if (guardCrossProjectWriteState.effectiveAllow.some((d) => inside(t, d)) || sessionScratchAllowed(t)) return true;
  if (guardCrossProjectWriteState.spaceOk && fold(t).startsWith(fold(guardCrossProjectWriteState.spacePrefix))) return true;
  if (sameRepoWorktree(t)) return true;
  return false;
}
const RECORD_FILE = /\.jsonl$/i;
// Whether removing a folder removes a record: the payload's own transcript under it, or a `.jsonl` under projects/ - a
// bounded walk (5,000 entries), past which it is taken to hold one.
function holdsRecord(dir: string): boolean {
  if (guardCrossProjectWriteState.TRANSCRIPT && inside(guardCrossProjectWriteState.TRANSCRIPT, dir)) return true;
  if (!guardCrossProjectWriteState.PROJECTS_DIR) return false;
  const start = inside(dir, guardCrossProjectWriteState.PROJECTS_DIR) ? dir : inside(guardCrossProjectWriteState.PROJECTS_DIR, dir) ? guardCrossProjectWriteState.PROJECTS_DIR : null;
  if (!start) return false;
  const stack = [start];
  let seen = 0;
  while (stack.length) {
    const d = (stack.pop() as string);
    let entries: import('fs').Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (++seen > 5000) return true;
      if (e.isDirectory()) stack.push(path.join(d, e.name));
      else if (RECORD_FILE.test(e.name)) return true;
    }
  }
  return false;
}
// A copy or move INTO a folder lands on `<folder>/<name>`: a record when the folder holds one directly.
function intoRecords(dir: string): boolean {
  if (guardCrossProjectWriteState.TRANSCRIPT && fold(path.dirname(guardCrossProjectWriteState.TRANSCRIPT)) === fold(dir)) return true;
  if (!guardCrossProjectWriteState.PROJECTS_DIR || !inside(dir, guardCrossProjectWriteState.PROJECTS_DIR)) return false;
  try { return fs.readdirSync(dir).some((n) => RECORD_FILE.test(n)); } catch { return false; }
}
export function recordAt(target: string, kind: string | null): string | null {
  const t = realish(target);
  if (guardCrossProjectWriteState.TRANSCRIPT && fold(t) === fold(guardCrossProjectWriteState.TRANSCRIPT)) return t;
  if (guardCrossProjectWriteState.PROJECTS_DIR && RECORD_FILE.test(t) && inside(t, guardCrossProjectWriteState.PROJECTS_DIR)) return t;
  if (kind === 'remove' && holdsRecord(t)) return t;
  if (kind === 'into' && intoRecords(t)) return t;
  return null;
}
export function recordBlock(what: string, shown: string) {
  global.BLOCK_DETAIL = { branch: 'transcript' };
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', which is or holds a session transcript - the record every receipt and hook\n` +
    `reads for the user's own answers. Nothing in a session writes, edits or removes one, and no receipt or allowance\n` +
    `opens it. Reading another project's transcript asks the user first; this session's own stays open. Drop this step; a note to keep goes in the project's memory folder.\n`,
  );
}
export function otherProjectName(target: string): string {
  let dir = path.dirname(realish(target));
  for (let i = 0; i < 64; i++) {
    if (holdsGit(dir)) return path.basename(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const parts = realish(target).split(path.sep);
  const rootParts = guardCrossProjectWriteState.ROOT.split(path.sep);
  let i = 0;
  while (i < parts.length && i < rootParts.length && parts[i] === rootParts[i]) i++;
  // On win32 the DRIVE LETTER is the root segment - the analogue of the empty string POSIX
  // absolute paths start with - so a target on another drive diverges at index 0 and 'D:' was
  // reported as the other project's name. That also hid the caller's glob bail-out from a target
  // like `/run*.log`, which resolves onto the cwd's drive: the divergence was the drive, not the
  // glob, so a session cleaning its own scratch was blocked and told to hand off to 'D:'.
  if (parts[i] === '' || /^[A-Za-z]:$/.test(parts[i] || '')) i++;

  return parts[i] || path.basename(path.dirname(realish(target)));
}
// `shown` is the token the session wrote (or the resolved path after a cd); `abs` is where it lands.
// What a subagent is told past the boundary: a refusal that names what to report; the prompt asks the user where one can answer, and nothing the session was allowed opens it.
export function seatRefusal(what: string, shown: string, where: string, report: string) {
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', ${where}. A subagent never writes outside its session's\n` +
    `boundary, and nothing the session was allowed opens it here. Do not retry or route around it: stop this change and\n` +
    `say in your result ${report} - the main session hands it off or asks the user.`,
  );
}
// The plugins-tree denial: no hand-off card (the tree is no project), dropping the change recommended.
export function pluginBlock(what: string, shown: string, tree: string) {
  global.BLOCK_DETAIL = { branch: 'plugin-code' };
  if (guardCrossProjectWriteState.SEAT) seatRefusal(what, shown, `inside ${tree} - the installed plugins' own code and registries`, 'what you meant to change and where its source lives');
  blockCall(guardCrossProjectWriteState.payload, 'critical',
    `Blocked: ${what} targets '${shown}', inside ${tree} - the installed plugins' own code and registries, where the\n` +
    `guards judging this session live; a change there can switch one off. A plugin's fix lands in its source repo.\n` +
    `Drop the change: say what you meant to change and where its source lives.\n` +
    `Plugin state (plugins/${PLUGIN_STATE}/), memory, plans and settings stay open.`,
  );
}
// A removal outside the project that takes a carved tree with it (`rm -rf ~/.claude`, a move of a folder holding the cache).
export function judgeRemoval(abs: string, what: string, shown: string) {
  const t = realish(abs);
  if (inside(t, guardCrossProjectWriteState.ROOT)) return;
  const tree = pluginTreeRemoved(t);
  if (tree && !pluginOpened(t, tree)) pluginBlock(what, shown, tree);
}
// R171: the memory folder an old start-folder settings.local.json names (Claude Code 2.1.211+ keeps the file at the
// repository root): the guard trusts only the root file, so the denial names the move instead of the cross-project ask -
// never for a file the repository supplies (untrackedLocal says no), and a removal where the root file sets its own key.
export function staleLocalBlock(what: string, shown: string, abs: string) {
  let stale = null;
  try { stale = layout && typeof layout.staleLocalMemory === 'function' ? layout.staleLocalMemory(guardCrossProjectWriteState.ROOT, { tracked: (f) => !untrackedLocal(f) }) : null; } catch { stale = null; }
  if (!stale || !inside(realish(abs), realish(stale.dir))) return;
  global.BLOCK_DETAIL = { branch: 'stale-local-memory' };
  blockCall(guardCrossProjectWriteState.payload, 'route', stale.rootSets
    ? `Blocked: ${what} targets '${shown}', in the memory folder ${stale.dir} that ${stale.file} names.\n` +
      `Claude Code 2.1.211 and later keep settings.local.json at ${stale.rootFile}, which sets its own autoMemoryDirectory, so Claude Code ignores this one.\n` +
      `Remove the autoMemoryDirectory key from ${stale.file}; this folder is not this project's memory.`
    : `Blocked: ${what} targets '${shown}', in the memory folder ${stale.dir} that ${stale.file} names.\n` +
      `Claude Code 2.1.211 and later keep settings.local.json at ${stale.rootFile}; it still reads the older file, but this guard trusts only ${stale.rootFile}.\n` +
      `Move the autoMemoryDirectory key into ${stale.rootFile}, remove it from ${stale.file}, then retry.`,
    stale.rootSets ? `remove the autoMemoryDirectory key from ${stale.file}`
      : `move the autoMemoryDirectory key into ${stale.rootFile}, remove it from ${stale.file}, then retry`,
  );
}
