// What the status files leave behind, taken back: the uninstall's removal and the session start's sweep of the folders older
// releases wrote (session-status.mts re-exports `removeStatus`).
import fs from 'node:fs';
import path from 'node:path';
import { depsOf, layoutOf, legacyStatusDir, linkedState, listFile, posix, readList, refusedBase, same, statusFolder, writeList } from './session-status-base.mts';
import { EXCLUDE_DEADLINE_MS, PRUNE_NAME, ROOT_FORM_LINE } from './session-status-constants.mts';
import { excludeFileOf, excludeLine, excludeMayHoldPair, isUnused, withoutPairs, workTreesOf } from './session-status-exclude.mts';
import type { Deps, DepsInput, ExcludeGroup, Removal, RemoveOptions, RemoveResult } from './session-status-types.mts';

// Whether a legacy status folder still holds a file a status write names.
function holdsStatusFile(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some((name) => { try { return PRUNE_NAME.test(name) && fs.lstatSync(path.join(dir, name)).isFile(); } catch { return false; } });
  } catch { return false; }
}
export const isFolder = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
// A list that is a link, a FIFO or any non-file is never replaced or removed by a sweep; an absent one may be written.
const listReplaceable = (file: string): boolean => { try { return fs.lstatSync(file).isFile(); } catch { return true; } };
// Takes the files a status write names out of one folder; `isYoung` says which stay for their age. False where the folder
// cannot be read.
function clearFiles(dir: string, out: RemoveResult, isYoung: (st: fs.Stats) => boolean = () => false): boolean {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return false; }
  for (const name of names) {
    if (!PRUNE_NAME.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || isYoung(st)) continue;
      fs.unlinkSync(file);
      out.files++;
    } catch { /* gone */ }
  }
  return true;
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
    if (!clearFiles(folder, out)) continue;
    try { fs.rmdirSync(folder); out.folders.push(folder); } catch { /* not empty, or gone */ }
  }
}
// The root and each listed base once, but the refused ones.
function basesOf({ d, L, root }: Removal, listed: string[]): string[] {
  const bases: string[] = [];
  const seen = new Set<string>();
  for (const base of [root, ...listed]) {
    if (!path.isAbsolute(base)) continue;
    const key = L.dirKey(base);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!refusedBase(base, root, d)) bases.push(base);
  }
  return bases;
}
// The age a file in this base must reach before the sweep takes it: the root's and a linked worktree's own top (a new-version
// session started there owns it); any other subfolder is an older version's litter, swept at any age.
function minAgeOf(base: string, { L, root, minAge }: Removal): number {
  if (!minAge) return 0;
  const key = L.dirKey(base);
  if (key === L.dirKey(root)) return minAge;
  const top = L.gitTopOf(base);
  const rootTop = L.gitTopOf(root);
  return top && L.dirKey(top) === key && !(rootTop && L.dirKey(rootTop) === key) ? minAge : 0;
}
// Takes a base's status files and its emptied folders. True where the base stays whole after the sweep: the except base while
// its folder exists, and any base still holding a status file.
function clearBase(base: string, now: number, run: Removal): boolean {
  const { L, root, sweeping, except, out } = run;
  const dir = legacyStatusDir(base);
  const key = L.dirKey(base);
  if (except && key === except) return isFolder(dir);
  const youngerThan = minAgeOf(base, run);
  clearFiles(dir, out, (st) => youngerThan > 0 && now - st.mtimeMs < youngerThan);
  const holds = sweeping && holdsStatusFile(dir);
  // the folders this module made, innermost first, each only once empty; the root's .claude is the uninstall's
  const tops = [dir, path.dirname(dir), ...(key === L.dirKey(root) ? [] : [path.join(base, '.claude')])];
  for (const at of tops) {
    try { if (fs.readdirSync(at).length) break; fs.rmdirSync(at); out.folders.push(at); } catch { break; }
  }
  return holds;
}
// The bases by the git common dir they share, so a main checkout and its linked worktrees cost one git call.
function groupsOf(bases: string[], holding: Set<string>, { L }: Removal): ExcludeGroup[] {
  const groups = new Map<string, ExcludeGroup>();
  for (const base of bases) {
    const top = L.gitTopOf(base);
    const line = top && excludeLine(top, base);
    if (!top || !line) continue;
    const key = L.dirKey(L.worktreeMain(top) || top);
    const group = groups.get(key) ?? { top, drop: new Set(), keep: new Set(), bases: [] };
    groups.set(key, group);
    group.bases.push(L.dirKey(base));
    (holding.has(L.dirKey(base)) ? group.keep : group.drop).add(line);
  }
  return [...groups.values()];
}
// Takes one group's pairs out of its exclude file. False where the time ran out before the work trees could be listed.
function clearPairs({ top, drop, keep }: ExcludeGroup, { d, sweeping, except, uptime, out }: Removal): boolean {
  const file = excludeFileOf(top, d);
  if (!file) return true;
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return true; }
  const inTime = uptime() <= EXCLUDE_DEADLINE_MS;
  const trees = inTime ? workTreesOf(top, d) : null;
  // the root form is one line of the common exclude, shared by the main checkout and every linked worktree: a sweep keeps
  // it while any work tree git lists still holds a legacy status file (an older release's session there writes it), and
  // when the list could not be read
  const rootFormNeeded = sweeping && (!trees || trees.some((tree) => holdsStatusFile(legacyStatusDir(tree))));
  // a line a base still holding a file needs, an except base's root form and a root form a work tree still needs are never dropped
  const droppable = (line: string): boolean => !keep.has(line) && !(line === ROOT_FORM_LINE && (except || rootFormNeeded));
  const next = withoutPairs(text, (line) => droppable(line) && (drop.has(line) || isUnused(line, trees)));
  if (next.dropped) { try { fs.writeFileSync(file, next.text); out.lines += next.dropped; } catch { /* left as it was */ } }
  return inTime;
}
// Takes the pairs of every group the deadline allows. Returns the bases not reached.
function clearExcludes(groups: ExcludeGroup[], run: Removal): Set<string> {
  const late = new Set<string>();
  let past = false;
  for (const group of groups) {
    if (!group.drop.size) continue;
    past = past || run.uptime() > EXCLUDE_DEADLINE_MS;
    // a group whose exclude file cannot hold a pair has nothing to be late for
    const missed = past ? excludeMayHoldPair(group.top) : !clearPairs(group, run) && !run.sweeping;
    if (missed) for (const key of group.bases) late.add(key);
  }
  return late;
}
// The list of bases, cut to those that stay, or removed where none does.
function keepInList(stay: string[], listed: string[], { d, root }: Removal): void {
  const file = listFile(root, d);
  if (!file || !listReplaceable(file)) return;
  try {
    if (!stay.length) fs.rmSync(file, { force: true });
    else if (!same(listed.map(posix), stay)) writeList(root, stay, d);
  } catch { /* the next start sweeps again */ }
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
    const run: Removal = {
      d, L, root, sweeping, out,
      except: typeof opt.except === 'string' && opt.except ? L.dirKey(opt.except) : null,
      minAge: opt.rootMinAgeMs !== undefined && opt.rootMinAgeMs > 0 ? opt.rootMinAgeMs : 0,
      uptime: d.uptime || (() => process.uptime() * 1000),
    };
    const now = d.clock();
    const listed = readList(root, d);
    const bases = basesOf(run, listed);
    const holding = new Set<string>();
    for (const base of bases) if (clearBase(base, now, run)) holding.add(L.dirKey(base));
    const late = clearExcludes(groupsOf(bases, holding, run), run);
    if (!sweeping) removeStateStatus(root, d, out);
    if (late.size) out.late = late.size;
    // an uninstall that ran out of time keeps the list, cut to the bases not reached, so a run again finds their pairs
    if (!sweeping && !late.size) { const file = listFile(root, d); try { if (file) fs.rmSync(file, { force: true }); } catch { /* none */ } return out; }
    const stay = bases.filter((base) => holding.has(L.dirKey(base)) || late.has(L.dirKey(base))).map(posix);
    if (sweeping) out.bases = stay.length;
    keepInList(stay, listed, run);
  } catch { /* what was done */ }
  return out;
}
