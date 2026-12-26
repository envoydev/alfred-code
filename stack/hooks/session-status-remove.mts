import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { CONTROL_RE, depsOf, gitCall, layoutOf, legacyStatusDir, linkedState, listFile, posix, readList, refusedBase, same, statusFolder, writeList } from './session-status-base.mts';
import { EXCLUDE_COMMENT, EXCLUDE_DEADLINE_MS, PRUNE_NAME, ROOT_FORM_LINE } from './session-status-constants.mts';
import type { Deps, DepsInput, ExcludeGroup, RemoveOptions, RemoveResult, StatusItem } from './session-status-types.mts';

// Out of git: `/<base from its top>/.claude/session-inspector/status/` in the common dir's info/exclude, one gitSafe
// spawn per common dir - a main checkout and its linked worktrees share one.
function excludeLine(top: string, base: string): string | null {
  const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
  const rel = posix(path.relative(real(top), real(base)));
  if (CONTROL_RE.test(rel)) return null;
  const escaped = rel.replace(/[\\*?[]/g, (c) => `\\${c}`);
  return escaped ? `/${escaped}/.claude/session-inspector/status/` : '/.claude/session-inspector/status/';
}
function excludeOne(common: string, top: string, base: string): string {
  try {
    const line = excludeLine(top, base);
    if (!line) return 'skipped';
    const file = path.join(common, 'info', 'exclude');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
    if (text.split(/\r?\n/).some((l) => l.trim() === line)) return 'present';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    fs.appendFileSync(file, `${text && !text.endsWith('\n') ? eol : ''}${EXCLUDE_COMMENT}${eol}${line}${eol}`);
    return 'added';
  } catch { return 'failed'; }
}
// Only the tests call this since the status file moved to the data root: they make the exclude pairs an older release
// wrote, the ones `removeStatus` takes back.
export function ensureExcluded(bases: unknown, deps?: DepsInput | null): string[] {
  const d = depsOf(deps);
  const list: string[] = Array.isArray(bases) ? bases : [];
  const out = list.map(() => 'skipped');
  try {
    const L = d.layout;
    if (!L) return out;
    const uptime = d.uptime || (() => process.uptime() * 1000);
    const exec = d.exec || execFileSync;
    const groups = new Map<string, [StatusItem, ...StatusItem[]]>();
    list.forEach((base, i) => {
      const top = L.gitTopOf(base);
      if (!top) return;
      const key = L.dirKey(L.worktreeMain(top) || top);
      const item = { i, base, top };
      const group = groups.get(key);
      if (group) group.push(item); else groups.set(key, [item]);
    });
    let late = false;
    for (const items of groups.values()) {
      if (late || uptime() > EXCLUDE_DEADLINE_MS) { late = true; for (const it of items) out[it.i] = 'late'; continue; }
      let common: string | null = null;
      try {
        const [cmd, argv, opts] = gitCall(d, ['-C', items[0].top, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
        const answer = String(exec(cmd, argv, opts)).trim();
        common = answer ? path.resolve(items[0].top, answer) : null;
      } catch { common = null; }
      for (const it of items) out[it.i] = common ? excludeOne(common, it.top, it.base) : 'failed';
    }
  } catch { /* what was decided */ }
  return out;
}

// Whether a legacy status folder still holds a file a status write names.
function holdsStatusFile(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some((name) => { try { return PRUNE_NAME.test(name) && fs.lstatSync(path.join(dir, name)).isFile(); } catch { return false; } });
  } catch { return false; }
}
export const isFolder = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
// A list that is a link, a FIFO or any non-file is never replaced or removed by a sweep; an absent one may be written.
const listReplaceable = (file: string): boolean => { try { return fs.lstatSync(file).isFile(); } catch { return true; } };
// Whether a work tree's own exclude file may hold the stack's pair: a file that is there without the marker comment, or a
// `.git` folder with none, holds nothing to take. A `.git` that is a file (a linked work tree) is read by git, so it may.
function excludeMayHoldPair(top: string): boolean {
  try {
    if (!fs.statSync(path.join(top, '.git')).isDirectory()) return true;
    try { return fs.readFileSync(path.join(top, '.git', 'info', 'exclude'), 'utf8').includes(EXCLUDE_COMMENT); } catch (e) { return !(e && (e as NodeJS.ErrnoException).code === 'ENOENT'); }
  } catch { return true; }
}
// The uninstall's take of the data-root status files: each distinct folder of the kept data root (`d.dataRoot`) and of the
// one the hook writes to, its status files and then the folder itself once empty. A folder behind a link that leaves the
// project is left alone. The exclude lines are the legacy sweep's; no line covers these files.
function removeStateStatus(root: string, d: Deps, out: RemoveResult): void {
  const seen = new Set<string>();
  for (const where of [d, { ...d, dataRoot: undefined }]) {
    let folder: string;
    try {
      folder = statusFolder(root, where);
      const key = layoutOf(d).dirKey(folder);
      if (seen.has(key)) continue;
      seen.add(key);
      if (linkedState(root, where)) continue;
    } catch { continue; }
    let names: string[] = [];
    try { names = fs.readdirSync(folder); } catch { continue; }
    for (const name of names) {
      if (!PRUNE_NAME.test(name)) continue;
      try {
        const file = path.join(folder, name);
        if (!fs.lstatSync(file).isFile()) continue;
        fs.unlinkSync(file);
        out.files++;
      } catch { /* gone */ }
    }
    try { fs.rmdirSync(folder); out.folders.push(folder); } catch { /* not empty, or gone */ }
  }
}
// UNINSTALL (audit 2026-11-03 SYS-03): what this module wrote for the project goes - under the root and each listed base,
// every file a status write names (`<id>.json`, a crashed write's `.tmp`), then the `status/`, `session-inspector/` and
// `.claude/` folders each only once empty; each exclude pair it added for those bases (the comment with the anchored line
// right under it); and the list of bases. Never a file session-inspector keeps there (HANDOFF.md, plans/, scores/), a
// file no status write names, a refused base (outside the project, a linked folder), a line of the user's own, nor
// another project's pair still in use in a shared git dir. A stack pair whose status folder exists in NONE of the
// repository's work trees goes too (E-batch SYS-03: a base the list had dropped kept its pair): it excludes nothing, and
// no write adds one back (the status file lives in the data root). Only a non-root pair is swept - the root-form pair goes through the list alone -
// and with no worktree listing (git failed or timed out) nothing is swept, today's reading.
// THE SWEEP (status-file-root design, Part 3): with `options` - `except` (a base left whole; only the tests pass one) or `rootMinAgeMs` (a file
// at the root, or in a listed linked worktree's own top, younger than that stays: a new-version session owns it) - the
// same care runs at SessionStart over the folders earlier versions left. A base still holding a status file, or one whose
// exclude group the deadline did not reach, keeps its list entry and its pair; the list is rewritten to those and removed
// only when none is left. An uninstall past the deadline keeps the list the same way. Returns { files, folders, lines } (and `bases` kept, when sweeping, and `late`, the bases not reached, when any); fail-open like the rest.
export function removeStatus(root: unknown, deps?: DepsInput | null, options?: RemoveOptions | null): RemoveResult {
  const d = depsOf(deps);
  const opt: RemoveOptions = options && typeof options === 'object' ? options : {};
  const sweeping = opt.except !== undefined || opt.rootMinAgeMs !== undefined;
  const out: RemoveResult = { files: 0, folders: [], lines: 0 };
  if (sweeping) out.bases = 0;
  try {
    if (typeof root !== 'string' || !root || !path.isAbsolute(root) || !d.layout) return out;
    const L = d.layout;
    const rootKey = L.dirKey(root);
    const exceptKey = typeof opt.except === 'string' && opt.except ? L.dirKey(opt.except) : null;
    const minAge = opt.rootMinAgeMs !== undefined && opt.rootMinAgeMs > 0 ? opt.rootMinAgeMs : 0;
    const now = d.clock();
    const rootTop = minAge ? L.gitTopOf(root) : '';
    // the age a file in this base must reach before the sweep takes it: the root's and a linked worktree's own top (a
    // new-version session started there owns it); any other subfolder is an older version's litter, swept at any age
    const minAgeOf = (b: string): number => {
      if (!sweeping || !minAge) return 0;
      const key = L.dirKey(b);
      if (key === rootKey) return minAge;
      const top = L.gitTopOf(b);
      return top && L.dirKey(top) === key && !(rootTop && L.dirKey(rootTop) === key) ? minAge : 0;
    };
    const bases: string[] = [];
    const seen = new Set<string>();
    const listed = readList(root, d);
    for (const b of [root, ...listed]) {
      if (typeof b !== 'string' || !path.isAbsolute(b)) continue;
      const key = L.dirKey(b);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!refusedBase(b, root, d)) bases.push(b);
    }
    // what stays whole after the sweep: the except base while its folder exists, any base still holding a status file
    const holding = new Set<string>();
    for (const b of bases) {
      const dir = legacyStatusDir(b);
      const key = L.dirKey(b);
      if (exceptKey && key === exceptKey) { if (isFolder(dir)) holding.add(key); continue; }
      const youngerThan = minAgeOf(b);
      let names: string[] | null = null;
      try { names = fs.readdirSync(dir); } catch { names = null; }
      for (const name of names || []) {
        if (!PRUNE_NAME.test(name)) continue;
        const file = path.join(dir, name);
        try {
          const st = fs.lstatSync(file);
          if (!st.isFile() || (youngerThan && now - st.mtimeMs < youngerThan)) continue;
          fs.unlinkSync(file);
          out.files++;
        } catch { /* gone */ }
      }
      if (sweeping && holdsStatusFile(dir)) holding.add(key);
      // the folders this module made, innermost first, each only once empty; the root's .claude is the uninstall's
      const tops = key === rootKey ? [dir, path.dirname(dir)] : [dir, path.dirname(dir), path.join(b, '.claude')];
      for (const at of tops) {
        try { if (fs.readdirSync(at).length) break; fs.rmdirSync(at); out.folders.push(at); } catch { break; }
      }
    }
    const uptime = d.uptime || (() => process.uptime() * 1000);
    const exec = d.exec || execFileSync;
    const groups = new Map<string, ExcludeGroup>();
    for (const base of bases) {
      const top = L.gitTopOf(base);
      if (!top) continue;
      const line = excludeLine(top, base);
      if (!line) continue;
      const key = L.dirKey(L.worktreeMain(top) || top);
      let group = groups.get(key);
      if (!group) { group = { top, drop: new Set(), keep: new Set(), bases: [] }; groups.set(key, group); }
      group.bases.push(L.dirKey(base));
      (holding.has(L.dirKey(base)) ? group.keep : group.drop).add(line);
    }
    const late = new Set<string>();
    let past = false;
    for (const { top, drop, keep, bases: members } of groups.values()) {
      if (!drop.size) continue;
      if (past || uptime() > EXCLUDE_DEADLINE_MS) {
        past = true;
        // a group whose exclude file cannot hold a pair has nothing to be late for
        if (excludeMayHoldPair(top)) for (const key of members) late.add(key);
        continue;
      }
      let common: string | null = null;
      try {
        const [cmd, argv, opts] = gitCall(d, ['-C', top, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
        const answer = String(exec(cmd, argv, opts)).trim();
        common = answer ? path.resolve(top, answer) : null;
      } catch { common = null; }
      if (!common) continue;
      const file = path.join(common, 'info', 'exclude');
      let text: string;
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      // every work tree of the repository, listed once; null when git could not answer
      let trees: string[] | null = null;
      try {
        if (uptime() > EXCLUDE_DEADLINE_MS) { if (!sweeping) for (const key of members) late.add(key); throw new Error('past the deadline'); }
        const [cmd, argv, opts] = gitCall(d, ['-C', top, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
        trees = String(exec(cmd, argv, opts)).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).trim()).filter(Boolean);
      } catch { trees = null; }
      // the root form is one line of the common exclude, shared by the main checkout and every linked worktree: a sweep keeps
      // it while any work tree git lists still holds a legacy status file (an older release's session there writes it), and
      // when the list could not be read
      const rootFormNeeded = sweeping && (!trees || trees.some((tree) => holdsStatusFile(legacyStatusDir(tree))));
      // a line a base still holding a file needs, an except base's root form and a root form a work tree still needs are never dropped
      const droppable = (line: string): boolean => !keep.has(line) && !(line === ROOT_FORM_LINE && (exceptKey || rootFormNeeded));
      const unused = (line: string): boolean => {
        const m = /^\/(.+)\/\.claude\/session-inspector\/status\/$/.exec(line);
        if (!m || !trees || !trees.length) return false;
        const rel = (m[1] ?? '').replace(/\\(.)/g, '$1');
        return !trees.some((t) => { try { return fs.statSync(path.join(t, rel, '.claude', 'session-inspector', 'status')).isDirectory(); } catch { return false; } });
      };
      // each row with its own line ending, so every other byte of the file stays as it was
      const rows = text.match(/[^\n]*\n|[^\n]+$/g) || [];
      const bare = (r: string): string => r.replace(/\r?\n$/, '').trim();
      const kept: string[] = [];
      let dropped = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] ?? '';
        const next = bare(rows[i + 1] ?? '');
        if (bare(row) === EXCLUDE_COMMENT && i + 1 < rows.length && droppable(next) && (drop.has(next) || unused(next))) { i++; dropped++; continue; }
        kept.push(row);
      }
      if (!dropped) continue;
      try { fs.writeFileSync(file, kept.join('')); out.lines += dropped; } catch { /* left as it was */ }
    }
    if (!sweeping) removeStateStatus(root, d, out);
    const listPath = listFile(root, d);
    // an uninstall that ran out of time keeps the list, cut to the bases not reached, so a run again finds their pairs
    if (late.size) out.late = late.size;
    if (!sweeping && !late.size) { try { if (listPath) fs.rmSync(listPath, { force: true }); } catch { /* none */ } return out; }
    const stay = bases.filter((b) => holding.has(L.dirKey(b)) || late.has(L.dirKey(b))).map(posix);
    if (sweeping) out.bases = stay.length;
    if (listPath && listReplaceable(listPath)) {
      try {
        if (!stay.length) fs.rmSync(listPath, { force: true });
        else if (!same(listed.map(posix), stay)) writeList(root, stay, d);
      } catch { /* the next start sweeps again */ }
    }
  } catch { /* what was done */ }
  return out;
}
