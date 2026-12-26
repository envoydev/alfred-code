// guard-ungated-commit-take-in.mts - what a commit takes in: its flags and paths as the command spells them, and the files and churn git counts for them.
// What the hook is for: see guard-ungated-commit-command.mts.
import path from 'node:path';
import type { CommitMatch, CommitSet, Scope } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { INDEX_MOVER } from './guard-ungated-commit-constants.mts';
import { underExcluded } from './guard-ungated-commit-exclusions.mts';
import {
  ADD_ALL, ADD_FORCED, ADD_SURVEY, ADD_UNREAD, ADD_UNREAD_LETTER, ADD_UPDATE, GIT_OUTPUT_MAX, HEAD, PLAIN_PATHS, SHELL_EXPANDS, SHORT_FLAGS, TOP_PATHSPEC, UNLISTED, WHOLE_TREE,
} from './guard-ungated-commit-gate-constants.mts';
import { numstatRows } from './guard-ungated-commit-git-text.mts';
import { commitArgs } from './guard-ungated-commit-git-words.mts';
import { emptyTree, git, readGitText } from './guard-ungated-commit-git.mts';
import { isBelow, ownPrefixes, preExisting, realPathOr, slashed } from './guard-ungated-commit-places.mts';

// What the commit takes in, read from the command: the commit's own flags and paths, and every `git add` before it.
// Each path is placed where ITS git call runs and handed to git as a top-relative `:(top)` pathspec - read from the
// repo top instead, a path named from a subfolder matched nothing, and 11 commit shapes counted as empty (2.1.6
// review B1). `unknown` marks a set the command does not spell out: a path word the shell expands (`$F`, `$(...)`,
// a backtick), a path outside this repo, an add fed by `xargs` or `--pathspec-from-file`, an interactive add or
// commit.
export function commitScope(ctx: UngatedCommitContext): Scope {
  if (ctx.scopeCache) return ctx.scopeCache;
  const commit = ctx.commitMatch as CommitMatch;
  const scope: Scope = { dryRun: false, amend: false, tracked: false, untracked: false, paths: [], commitPaths: [], mode: '', unknown: commit.opaque || !commit.call };
  const place = (dir: string, word: string) => {
    if (!ctx.gitTop || SHELL_EXPANDS.test(word)) return null;
    if (word.startsWith(':')) return word === WHOLE_TREE ? WHOLE_TREE : null;
    const rel = slashed(path.relative(ctx.gitTop, path.resolve(dir, (ctx.nativePath as (p: string) => string)(word))));
    if (rel === '') return WHOLE_TREE;
    return isBelow(rel) ? `${TOP_PATHSPEC}${rel}` : null;
  };
  const placeAll = (dir: string, words: string[], into: string[]) => {
    for (const w of words) {
      const p = place(dir, w);
      if (p === null) { scope.unknown = true; if (!scope.opaqueWord && SHELL_EXPANDS.test(w)) scope.opaqueWord = w; }
      into.push(p === null ? w : p);
    }
  };
  if (!commit.opaque && commit.call) {
    const { flags, paths } = commitArgs(commit.call.argv);
    scope.dryRun = flags.has('--dry-run');
    scope.amend = flags.has('--amend');
    scope.tracked = flags.has('-a') || flags.has('--all') || flags.has('--pathspec-from-file');
    // U26a: `--amend --only` (or -o) with no path and no -a rewrites the message alone - git takes nothing from the index
    scope.messageOnly = scope.amend && (flags.has('--only') || flags.has('-o')) && !paths.length && !scope.tracked;
    if (flags.has('-p') || flags.has('--patch') || flags.has('--interactive')) scope.unknown = true;
    if (paths.length) {
      placeAll(ctx.callDir(commit.call), paths, scope.commitPaths);
      scope.mode = flags.has('-i') || flags.has('--include') ? 'include' : 'only';
    }
  }
  for (const call of ctx.addCalls) {
    if (call.at >= commit.index) break;
    const args = call.argv;
    const flags = args.filter((a) => a.startsWith('-'));
    if (flags.some((a) => ADD_SURVEY.test(a))) continue; // a survey or a dry run stages nothing
    if (call.xargs || flags.some((a) => ADD_UNREAD.test(a) || (SHORT_FLAGS.test(a) && ADD_UNREAD_LETTER.test(a.slice(1))))) {
      scope.unknown = true;
      continue;
    }
    if (flags.some((a) => ADD_UPDATE.test(a))) scope.tracked = true;
    if (flags.some((a) => ADD_ALL.test(a)) || args.includes(WHOLE_TREE)) { scope.tracked = true; scope.untracked = true; continue; }
    placeAll(ctx.callDir(call), args.filter((a) => !a.startsWith('-')), scope.paths);
  }
  ctx.scopeCache = scope;
  return scope;
}

// The files a set of pathspecs covers, each with its churn against HEAD, named from the repo top: with no scope the
// whole tree, else the index plus what `-a`, a chained `git add` or the named paths (`--only` / `--include`) take in.
// Left out: the docs root, the data root's state/ (the receipt lives there) and statistics/, and what was untracked when
// the change began.
// `every` lists what git would take in, the docs root, the data root and the files untracked at the start included
// (takenExcluded): the size bar leaves those out, an exclusion the user named does not.
export function measure(ctx: UngatedCommitContext, scope: Scope | null, base = HEAD, every = false): CommitSet {
  const top = ctx.gitTop || ctx.root;
  const rootRel = slashed(path.relative(top, realPathOr(ctx.root)));
  const before = new Set([...preExisting(ctx)].map((f) => (isBelow(rootRel) ? `${rootRel}/${f}` : f)));
  const own = ownPrefixes(ctx, top);
  const keep = (f: string): boolean => f !== '' && (every || !own.some((p) => f.startsWith(p)));
  const run = (args: string[]) => readGitText(ctx, [...PLAIN_PATHS, ...args], { cwd: top, maxBuffer: GIT_OUTPUT_MAX.names });
  const tracked: Map<string, number> = new Map();
  if (scope && scope.messageOnly) return { top, tracked, untracked: [], count: 0 }; // U26a: the message alone
  const numstat = (base: string[], paths: string[]) => {
    const rows = numstatRows(run([...base, '--numstat', '-z', ...(every ? ['--no-renames'] : []), ...(paths.length ? ['--', ...paths] : [])]));
    for (const row of rows) if (keep(row.path)) tracked.set(row.path, row.churn);
  };
  const untracked: Set<string> = new Set();
  const others = (paths: string[]) => {
    for (const f of run(['ls-files', '-z', '--full-name', '--others', '--exclude-standard', ...(paths.length ? ['--', ...paths] : [])]).split('\0')) {
      if (keep(f) && (every || !before.has(f))) untracked.add(f);
    }
  };
  if (!scope) {
    numstat(['diff', base], []);
    others([]);
  } else if (scope.mode === 'only') {
    numstat(['diff', base], scope.commitPaths);
    if (scope.untracked || scope.paths.length) others(scope.commitPaths);
  } else {
    numstat(['diff', '--cached'], []);
    if (scope.mode === 'include') numstat(['diff', base], scope.commitPaths);
    if (scope.tracked) numstat(['diff', base], []);
    else if (scope.paths.length) numstat(['diff', base], scope.paths);
    if (scope.untracked) others([]);
    else if (scope.paths.length) others(scope.paths);
  }
  return { top, tracked, untracked: [...untracked], count: tracked.size + untracked.size };
}

// The receipt's spec: is measured on what THIS commit takes in (2.1.6 H2): on the whole tree, narrowing a commit
// never helped - the A/B runs hit 'the tree has M uncommitted' in 12 of 12 PR runs, and 3 stopped there. The whole
// tree stands in when the command does not spell the set out (`unknown` above, `git $C`, a chained git call that
// moves the index some other way - `git rm`, `git mv`, `git stash pop`, ...), and when named paths resolve to
// nothing while the tree is dirty - a set the guard could not place, never an empty commit. An unborn HEAD throws, as
// `git diff HEAD` always did. Its callers each meet that throw their own way: judgeReceipt's answered: check refuses the receipt,
// the count checks and the receipt-mtime check refuse the act as unmeasured, batchProblem keeps the commits alone, and barSet measures the first commit against the empty tree (`barBase`);
// editedAfterReview and changedSince read it through `commitSetFromBar`, which measures an unborn HEAD against the empty tree, so only another git failure reaches their callers.
// A command with no commit in it measures the whole tree here, though no publish check asks it to.
export function commitSet(ctx: UngatedCommitContext): CommitSet {
  if (ctx.commitSetCache) return ctx.commitSetCache;
  git(ctx, 'rev-parse --verify -q HEAD');
  ctx.commitSetCache = commitSetOn(ctx, HEAD);
  return ctx.commitSetCache;
}

// `commitSet` where HEAD exists, and the set read off the empty tree while the repository holds no commit, as the bar reads it. Any other
// git failure (a timeout included) throws as `barBase` does, so the caller leaves the call unmeasured and refuses it.
// The set off the empty tree is kept on the call's context in `commitSetBarCache`, apart from `commitSetCache` (a HEAD-based set must not
// read an empty-tree answer), so `editedAfterReview` and `changedSince` measure it once.
export function commitSetFromBar(ctx: UngatedCommitContext): CommitSet {
  if (ctx.commitSetBarCache) return ctx.commitSetBarCache;
  const base = barBase(ctx);
  return base === HEAD ? commitSet(ctx) : (ctx.commitSetBarCache = commitSetOn(ctx, base));
}

// What the commit bar measures against: HEAD, or - while the repository holds no commit yet - the empty tree, so a first
// commit is judged by what it adds, as any other is. Outside a repository, or when the empty tree cannot be read either,
// it throws: the caller refuses the call as unmeasured, or passes it outside a repository.
export function barBase(ctx: UngatedCommitContext): string {
  try { git(ctx, 'rev-parse --verify -q HEAD'); return HEAD; } catch (e) {
    if (ctx.gitTimedOut(e) || !ctx.gitTop) throw e;
  }
  return emptyTree(ctx);
}

// `commitSet`'s measure over a given base, never cached: a set read off the empty tree is no answer for the callers that need a HEAD.
export function commitSetOn(ctx: UngatedCommitContext, base: string): CommitSet {
  // A push alone (or a merge) names no commit: `commitMatch` is null, and the whole tree stands in, as for an opaque one.
  const match = ctx.commitMatch as CommitMatch | null;
  const moved = !!match && ctx.calls.some((c) => c.at < match.index && INDEX_MOVER.has(c.sub));
  const scope = !match || match.opaque || moved ? null : commitScope(ctx);
  let set = measure(ctx, scope && !scope.unknown ? scope : null, base);
  if (scope && !scope.unknown && !scope.messageOnly && !set.count && (scope.paths.length || scope.commitPaths.length)) {
    const tree = measure(ctx, null, base);
    if (tree.count) set = tree;
  }
  set.opaqueWord = scope && scope.unknown && scope.opaqueWord ? scope.opaqueWord : '';
  return set;
}

// The first file this commit takes in that sits at or under a path the user's turn leaves out, '' for none. Where the
// command does not let the set be listed - an unread call, a chained index mover, a forced add (an ignored file is in no
// list), a second commit - it is `(unlisted)`: the exclusion cannot be checked, so the commit is not covered.
export function takenExcluded(ctx: UngatedCommitContext, excluded: string[]): string {
  const match = ctx.commitMatch as CommitMatch;
  const scope = match.opaque ? null : commitScope(ctx);
  if (!scope || scope.unknown || ctx.calls.some((c) => (c.at < match.index && INDEX_MOVER.has(c.sub)) || (c.sub === 'commit' && c.at > match.index))
    || ctx.addCalls.some((c) => c.argv.some((a) => ADD_FORCED.test(a)))) return UNLISTED;
  const base = barBase(ctx);
  const set = measure(ctx, scope, base, true);
  const named = [...scope.paths, ...scope.commitPaths];
  const sets = !set.count && !scope.messageOnly && named.length ? [set, measure(ctx, null, base, true)] : [set];
  const files = [...sets.flatMap((s) => [...s.tracked.keys(), ...s.untracked]), ...named.map((p) => (p.startsWith(TOP_PATHSPEC) ? p.slice(TOP_PATHSPEC.length) : p))];
  // a path written from the session's folder above the repo ('api/config.yml', the repo at api/) names the file from there
  // A linked worktree is the same project at another place, so the repo is named from where its main checkout sits; a
  // read that fails names it from where the commit runs.
  const place = () => { try { return ctx.layout?.mainCounterpart(set.top) || set.top; } catch { return set.top; } };
  const rel = ctx.projectDir ? slashed(path.relative(realPathOr(ctx.projectDir), realPathOr(place()))) : '';
  const below = isBelow(rel) ? `${rel}/` : '';
  return files.find((f) => underExcluded(f, excluded) || (!!below && underExcluded(below + f, excluded))) || '';
}
