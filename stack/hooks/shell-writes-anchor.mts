// shell-writes-anchor.mts - cd, pushd and popd: the folder each later write lands in (cdsOf, anchorer, anchorAt).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import path from 'node:path';
import type { Anchor, AnchorFrame, AnchorState, Cd, NormFn, Parsed, Tok } from './shell-writes-types.mts';
import { isVar, unquote } from './shell-writes-quote.mts';
import { CD_VERBS, MAX_PATH, POPD_VERBS, SIMPLE_DIR } from './shell-writes-words-constants.mts';

// ---- cd, pushd, popd: where each later write lands ---------------------------------------------------------------
// `cd` / `pushd` earlier in the command move the anchor for everything after them. A target that cannot be followed
// (`cd -`, `cd $DIR`, a relative cd from an unknown place) makes the anchor unknown, and an unknown anchor judges
// nothing relative - never guess. PowerShell spells the same move Set-Location (sl, chdir) or Push-Location, a -Path /
// -LiteralPath name optional. The verbs are found as command words (the walker above), never by a regex scan from
// every separator: the old `(?:^|&&|...)\s*(?:cd|...)` crossed newlines, so a comment block rescanned to its end from
// every line (re-verify 3 R3-M3).
// The cds of a parsed command, in order: { 1: the target as written, dequoted; index; end: where the subshell it runs
// in closes (undefined at the top); pushd }, and a `popd` as { index, popd, end } (2.1.6 review m4).
export function cdsOf(P: Parsed): Cd[] {
  const cds: Cd[] = [];
  for (const cmd of P.cmds) {
    // in the reading where no body ran, a cd in one moves no more than a subshell's would
    const endOf = (at: number): number | undefined => {
      const body = P.bodyEnd?.(at);
      return body === undefined || (cmd.end !== undefined && cmd.end <= body) ? cmd.end : body;
    };
    for (const c of cmd.cands) {
      const verb = c.name.toLowerCase();
      if (POPD_VERBS.has(verb)) { cds.push({ index: (cmd.words[c.at] as Tok).s, popd: true, end: endOf((cmd.words[c.at] as Tok).s) }); continue; }
      if (!CD_VERBS.has(verb)) continue;
      let a = 0;
      while (a < c.argv.length && /^-[LPe@]+$/.test(c.argv[a] as string)) a++; // `cd -P <dir>`
      if (a < c.argv.length && /^-(?:literal)?path$/i.test(c.argv[a] as string)) a++;
      if (a >= c.argv.length) continue;
      cds.push({ 0: (c.args[a] as Tok).raw, 1: c.argv[a], index: (cmd.words[c.at] as Tok).s, end: endOf((cmd.words[c.at] as Tok).s), pushd: verb === 'pushd' || verb === 'push-location' });
    }
  }
  return cds;
}
// The directory a path written at `index` resolves from: `root` moved by every cd before it, or null once a cd cannot
// be followed. `norm` turns a cd's target into a path (the guard adds its tilde and Git Bash mount spellings). A cd
// whose subshell - `( ... )`, `$( ... )`, a backtick pair - closed before `index` moved only that subshell, and a
// `popd` returns to the directory its `pushd` left (2.1.6 review m4). Compiled once per command (`anchorer`): the cds
// are folded in order with a stack of the subshells they run in, each state saved, so a query is a binary search plus
// the subshells that closed since - a fold per write made nested `cd sub && touch f` lines quadratic (R3-M3). A directory
// past MAX_PATH characters is no place a write can land (the kernel refuses the path) and resolving it again per `cd`
// is quadratic in the path itself: it becomes unknown, and `tooLong` names the cd that got there, which scanShell
// reports as unread.
export function anchorer(cds: Cd[], root: string | null, norm: NormFn = unquote) {
  const at: number[] = [];
  const states: AnchorState[] = [];
  let tooLong = -1;
  let st: AnchorState = { cwd: root, pushed: null, frames: null };
  const popTo = (q: number, s: AnchorState): AnchorState => {
    if (!s.frames || s.frames.end >= q) return s; // nothing closed since: the saved state stands
    let { cwd, pushed } = s;
    let frames: AnchorFrame | null = s.frames;
    while (frames && frames.end < q) { cwd = frames.cwd; pushed = frames.pushed; frames = frames.rest; }
    return { cwd, pushed, frames };
  };
  for (const c of cds) {
    st = popTo(c.index, st);
    let { cwd, pushed, frames } = st;
    if (c.end !== undefined && (!frames || frames.end !== c.end)) frames = { end: c.end, cwd, pushed, rest: frames };
    if (c.popd) {
      if (pushed) { cwd = pushed.dir; pushed = pushed.rest; }
    } else {
      if (c.pushd) pushed = { dir: cwd, rest: pushed };
      const t = norm(c[1] as string);
      if (t === '-' || isVar(t) || (cwd === null && !path.isAbsolute(t))) cwd = null;
      else if (SIMPLE_DIR.test(t) && path.isAbsolute(cwd as string)) cwd = (cwd as string).endsWith(path.sep) ? (cwd as string) + t : (cwd as string) + path.sep + t;
      else if (t === '..' && path.isAbsolute(cwd as string)) cwd = path.dirname(cwd as string);
      else cwd = path.isAbsolute(t) ? path.resolve(t) : path.resolve(cwd as string, t);
      if (cwd !== null && cwd.length > MAX_PATH) { cwd = null; if (tooLong < 0) tooLong = c.index; }
    }
    st = { cwd, pushed, frames };
    at.push(c.index);
    states.push(st);
  }
  const f = (index: number): string | null => {
    let lo = 0;
    let hi = at.length - 1;
    let k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if ((at[mid] as number) < index) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    return k < 0 ? root : popTo(index, (states[k] as AnchorState)).cwd;
  };
  f.tooLong = tooLong;
  return f;
}
// anchorAt(cds, index, root, norm) - the same answer through a compiled anchorer, cached per (cds, norm, root): the
// callers query it once per write.
const anchorCache = new WeakMap<Cd[], Map<NormFn, Map<string | null, Anchor>>>();
export function compiledAnchor(cds: Cd[], root: string | null, norm: NormFn = unquote): Anchor {
  let byNorm = anchorCache.get(cds);
  if (!byNorm) anchorCache.set(cds, (byNorm = new Map()));
  let byRoot = byNorm.get(norm);
  if (!byRoot) byNorm.set(norm, (byRoot = new Map()));
  let f = byRoot.get(root);
  if (!f) byRoot.set(root, (f = anchorer(cds, root, norm)));
  return f;
}
export function anchorAt(cds: Cd[], index: number, root: string | null, norm: NormFn = unquote): string | null {
  return compiledAnchor(cds, root, norm)(index);
}
