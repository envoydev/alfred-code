// guard-ungated-commit-push.mts - what a push or a publish sends, and where it goes: the refs it names, the commits no remote holds, the projects those commits touch.
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { MANIFESTS, PUSH_SET_FLAG, PUSH_VALUE_OPT } from './guard-ungated-commit-constants.mts';
import {
  CLOCK_SLACK_MS, DESTINATION_CONFIG, DESTINATION_FLAG, DESTINATION_SETTINGS, DESTINATION_TIMEOUT_MS, EVERY_TAG_FLAGS, GIT_OUTPUT_MAX, HEAD, PLAIN_PATHS, PLAIN_REF, PROJECT_CONTAINER, PROJECT_FILE,
  TAGS_PREFIX,
} from './guard-ungated-commit-gate-constants.mts';
import { splitRefspec } from './guard-ungated-commit-git-text.mts';
import { git, readGitText } from './guard-ungated-commit-git.mts';
import { docsPrefix, ownPrefixes } from './guard-ungated-commit-places.mts';
import type { Goes } from './guard-ungated-commit-reading-types.mts';

const require = createRequire(import.meta.url);

// Pushing and merging are what put the work where other people and CI get it, and until this
// existed nothing gated either: replayed across four bundles, every `git push` and `gh pr merge`
// passed every guard. In one session the FIRST state-changing act published unpushed commits 18
// minutes before any receipt existed, and 40 files reached a shared `develop` ungated.
// `ahead` reads HEAD against ITS upstream, so a push of another ref - `git push origin feature`, `feature:main`, a tag -
// or of a set (`--all`, `--tags`, `--mirror`, `--follow-tags`) was judged by a level HEAD and ran ungated (audit
// 2026-10-08, replayed). Only the current branch, HEAD or `@` pushed under its own name rides the upstream reading.
export function pushNamesOtherRefs(ctx: UngatedCommitContext, argv: unknown[]): boolean {
  let branch = '';
  try { branch = git(ctx, 'rev-parse --abbrev-ref HEAD'); } catch { branch = ''; }
  const own = new Set(['HEAD', '@', ...(branch && branch !== 'HEAD' ? [branch, `refs/heads/${branch}`] : [])]);
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (a === '--') { for (const word of argv.slice(i + 1)) positional.push(String(word)); break; }
    if (PUSH_SET_FLAG.test(a)) return true;
    if (PUSH_VALUE_OPT.has(a)) { i++; continue; }
    if (!a.startsWith('-')) positional.push(a);
  }
  return positional.slice(1).some((spec) => {
    const { src, dst } = splitRefspec(spec);
    return !own.has(src) || (dst !== null && !own.has(dst));
  });
}

// What a publish sends, as the `git log` positives: a git push's own sources (`wip.pushTargets`, the parse refuseWipPush already
// runs - the checked-out branch for a bare push, each named branch, tag or revision, every local branch for `--all` / `--mirror`), HEAD for a
// push naming no branch (a delete) and for a forge act (a merge or a pull request, whose real head the receipt's own check reads).
// `pushTargets` drops a `refs/tags/` source, so those are read from the same `pushPositionals` words; `--tags` and `--mirror` add every
// tag. A push the reader could not read, or one hidden in a substitution, sends every local branch and tag. Without the wip helper the
// sources cannot be read: that throws, and the caller refuses the receipt as unmeasured.
export function sentSources(ctx: UngatedCommitContext): { branches: boolean, tags: boolean, revs: string[] } {
  const pushes = ctx.calls.filter((c) => c.sub === 'push');
  if (!ctx.publishMatch || !ctx.publishMatch.git) return { branches: false, tags: false, revs: [HEAD] };
  if (ctx.publishMatch.hidden || !pushes.length || pushes.some((c) => c.opaque)) return { branches: true, tags: true, revs: [HEAD] };
  const wip = require('./guard-ungated-commit-wip.mts') as typeof import('./guard-ungated-commit-wip.mts');
  const revs: string[] = [];
  let branches = false;
  let tags = false;
  for (const c of pushes) {
    const argv = c.argv || [];
    if (argv.some((a) => EVERY_TAG_FLAGS.includes(a))) tags = true;
    const found = wip.pushTargets(argv, '', null, []);
    if (found.kind === 'all') { branches = true; continue; }
    const named = found.targets.map((t) => t.src);
    // a tag source, or a source sent to a tag (`<src>:refs/tags/x`), which pushTargets drops; a delete sends no commit, whatever it names
    if (!wip.pushDeletes(argv)) {
      for (const spec of wip.pushPositionals(argv).slice(1)) {
        const { src, dst } = splitRefspec(spec);
        if (src !== '' && (src.startsWith(TAGS_PREFIX) || dst?.startsWith(TAGS_PREFIX))) named.push(src);
      }
    }
    for (const src of named.length ? named : [HEAD]) if (!revs.includes(src)) revs.push(src);
  }
  return { branches, tags, revs: revs.length ? revs : [HEAD] };
}

// The files of the local commits made after `at` that no remote-tracking ref holds - what a publish sends that the pick never saw.
// `--not --remotes`, never `@{u}`: a branch with no upstream still has a defined set (every commit no remote holds), where `@{u}` fails.
// The commit's own time (%ct, seconds) against the same 2s slack. A commit that lists no file (a merge, an empty commit) is named by its
// short sha, since it brings in work the pick never saw. A git failure throws: a timeout is the caller's refusal, and any other failure
// (a source that does not resolve included) leaves the pick unmeasured, which the caller refuses too.
export function sentSince(ctx: UngatedCommitContext, at: number): string[] {
  const { branches, tags, revs } = sentSources(ctx);
  // the closing `--` reads each source as a revision: a branch named like a top-level file (`main` beside a file `main`) is not ambiguous
  const args = [...PLAIN_PATHS, 'log', '--format=%x01%ct %h', '--name-only', ...(branches ? ['--branches'] : []), ...(tags ? ['--tags'] : []), '--not', '--remotes', '--not', '--end-of-options', ...revs, '--'];
  const text = readGitText(ctx, args, { cwd: ctx.gitTop || ctx.root, maxBuffer: GIT_OUTPUT_MAX.list });
  const out: string[] = [];
  for (const block of text.split('\x01').slice(1)) {
    const [head = '', ...names] = block.split('\n');
    const [time = '', sha = ''] = head.split(' ');
    if (Number(time) * 1000 <= at + CLOCK_SLACK_MS) continue;
    const files = names.filter(Boolean);
    for (const f of files.length ? files : [`commit ${sha}`]) if (!out.includes(f)) out.push(f);
  }
  return out;
}

// The project a changed file belongs to, for the push-scope check: the name under a common
// monorepo container (apps/libs/packages/projects/services/modules - the shape `nx test auth`
// names), else the top-level directory. A root-level file names no project - it is workspace-wide
// by construction, which is why a doc or single-file push never needs a scope: line.
// A plain top-level directory is a project only when it carries its OWN build manifest: in an
// ordinary repo `scripts/`, `docs/` and `src/` are folders, not projects, and counting them would
// demand a scope: line on every push that spans two directories.
const ownsManifest = (ctx: UngatedCommitContext, dir: string): boolean => {
  try {
    const entries = fs.readdirSync(path.join(ctx.root, dir));
    return entries.some((e) => MANIFESTS.includes(e) || PROJECT_FILE.test(e));
  } catch { return false; }
};

function projectOf(ctx: UngatedCommitContext, file: string): string | null {
  const [top = '', second, ...rest] = file.replace(/\\/g, '/').split('/');
  if (second === undefined) return null;
  if (rest.length && PROJECT_CONTAINER.test(top)) return second;
  return ownsManifest(ctx, top) ? top : null;
}

// The projects a PUBLISH is taking out: the commits ahead of upstream, not the working tree (a
// push's spec already draws that distinction). Docs-root and data-root state files are excluded the same way
// commitSet() excludes them - the receipt lives there and names no project of its own.
// A FIRST push has no upstream to diff against, and the scope check read no project at all (audit 2026-10-08): its
// commits are the ones no remote branch holds yet.
export function pushTouchedProjects(ctx: UngatedCommitContext): string[] {
  let files: string[] = [];
  // A read the budget cut off is no 'no projects': the timeout goes up to the retry refusal, as the commit half's reads do.
  try { files = git(ctx, '-c core.quotePath=false diff @{u}..HEAD --name-only').split('\n').filter(Boolean); }
  catch (e) {
    if (ctx.gitTimedOut(e)) throw e;
    try { files = git(ctx, '-c core.quotePath=false log --name-only --format= HEAD --not --remotes').split('\n').filter(Boolean); } catch (e2) { if (ctx.gitTimedOut(e2)) throw e2; files = []; }
  }
  const pre = docsPrefix(ctx);
  // ab-HO3: what an act never commits is no project either - the data root's state/ and statistics/ beside the docs root
  // (ownPrefixes, the set commitSet() leaves out): a data root in a manifest-owning folder read its ledger rows as one.
  let own: string[] = [];
  try { own = ownPrefixes(ctx, ctx.gitTop || ctx.root); } catch { own = []; }
  const out: Set<string> = new Set();
  for (const f of files) {
    const rel = f.replace(/\\/g, '/');
    if ((pre && rel.startsWith(pre)) || own.some((p) => rel.startsWith(p))) continue;
    const p = projectOf(ctx, f);
    if (p) out.add(p);
  }
  return [...out];
}

// Does a push of this command go to `branch`? Yes, unless the branch it goes to is certainly another one (J4).
// Anything unread here goes there, and so does a publish that is no `git push`.
export function goesTo(ctx: UngatedCommitContext): Goes {
  return (branch) => {
    const calls = (ctx.calls || []).filter((c) => c.sub === 'push');
    return !calls.length || calls.some((push) => {
      try {
        const wip = require('./guard-ungated-commit-wip.mts') as typeof import('./guard-ungated-commit-wip.mts');
        const argv = (push.argv || []).map(String);
        // every branch, another remote word, or config given on the command that moves the target
        if (push.opaque || push.xargs || argv.some((a) => DESTINATION_FLAG.test(a))) return true;
        if (push.configEnv.length || push.config.some((c) => DESTINATION_CONFIG.test(String(c)))) return true;
        const names = wip.pushPositionals(argv).slice(1).map((ref) => (ref.replace(/^\+/, '').split(':').at(-1) ?? '').replace(/^(?:refs\/)?heads\//, ''));
        // a glob, an expansion or a ref the reader did not resolve is no certain name
        if (names.some((name) => name !== '@' && !PLAIN_REF.test(name))) return true;
        const named = names.filter((name) => name !== 'HEAD' && name !== '@');
        if (named.includes(branch)) return true;
        if (names.length && named.length === names.length) return false;
        const read = (args: string[]): string => {
          try { return readGitText(ctx, args, { cwd: ctx.callDir(push), timeout: DESTINATION_TIMEOUT_MS }).trim(); }
          catch (e) { if ((e as { status?: number }).status === undefined) throw e; return ''; }
        };
        const current = read(['rev-parse', '--abbrev-ref', 'HEAD']);
        if (['', 'HEAD', branch].includes(current)) return true;
        if (names.length) return false;
        // a bare push goes where the config sends it
        if (read(['config', '--get-regexp', DESTINATION_SETTINGS]).split('\n').some((l) => l && (!l.startsWith('push.default ') || l.endsWith(' matching')))) return true;
        const to = read(['rev-parse', '--symbolic-full-name', '@{push}']) || read(['rev-parse', '--symbolic-full-name', '@{upstream}']);
        return to.replace(/^refs\/(?:remotes\/[^/]+|heads)\//, '') === branch;
      } catch { return true; }
    });
  };
}
