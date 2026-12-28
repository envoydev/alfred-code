// guard-ungated-commit-wip-push.mts - refuses a push that carries a `wip:` commit to a branch that is not a wip/ one.
// A part of guard-ungated-commit-command.mts. What is a wip branch, mover or target is read in guard-ungated-commit-wip.mts, a helper that may be missing.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { blockCall, gitTimedOut, refuseTimedOut } from './guard-ungated-commit-block.mts';
import { HISTORY_MOVER, PUBLISH_VERB } from './guard-ungated-commit-constants.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { pushDry } from './guard-ungated-commit-git-words.mts';
const require = createRequire(import.meta.url);

type WipModule = typeof import('./guard-ungated-commit-wip.mts');
type Reads = {
  run: (args: string[]) => string,
  resolves: (rev: string) => boolean,
  lines: (args: string[]) => string[],
  unread: (e: unknown) => never,
};

// The git reads of one push, in the folder it runs in. A read that fails refuses the push (`unread`).
function gitReads(ctx: UngatedCommitContext, cwd: string, unread: (e: unknown) => never): Reads {
  const run = (args: string[]) => execFileSync(...ctx.gitSafe(args, { cwd, timeout: ctx.gitTimeout(), maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8').trim();
  // A rev-parse that finds nothing exits 1 with no output; any other failure is unread.
  const resolves = (rev: string): boolean => {
    try { return run(['rev-parse', '--verify', '--quiet', '--end-of-options', rev]).length > 0; }
    catch (e) { if ((e as { status?: number }).status === 1) return false; return unread(e); }
  };
  const lines = (args: string[]): string[] => { try { return run(args).split('\n').filter((l) => l !== ''); } catch (e) { return unread(e); } };
  return { run, resolves, lines, unread };
}

// The log of the subjects past `base`; with no base, of the commits no remote branch but a wip/ one holds.
const subjectLog = (base: string | undefined, to: string): string[] => (base !== undefined
  ? ['log', '--format=%s', '--end-of-options', `${base}..${to}`]
  : ['log', '--format=%s', '--not', '--exclude=*/wip/*', '--remotes', '--not', '--end-of-options', to]);

// Does the switch or checkout `argv` move HEAD to a branch whose own commits hold a wip: subject?
function carriesWip(wip: WipModule, { run, resolves, lines, unread }: Reads, argv: string[], branch: string, remote: string): boolean {
  let carries = wip.isWipBranch(branch);
  let target = wip.headTarget(argv);
  // `-` and `@{-N}` name an earlier branch: git says which, before the command runs; no such branch means the switch fails and moves nothing.
  const previous = wip.previousBranchRef(target);
  if (!carries && previous !== null) {
    try { target = run(['rev-parse', '--abbrev-ref', previous]); } catch (e) { if (gitTimedOut(e)) unread(e); target = null; }
  }
  // a move back to a wip/ branch carries its own commits, wherever the push then sends HEAD
  if (!carries && target !== null && wip.isWipBranch(target)) carries = true;
  if (!carries && target !== null && resolves(`refs/heads/${target}`)) {
    let up = '';
    try { up = run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${target}@{u}`]); } catch (e) { if (gitTimedOut(e)) unread(e); }
    // an upstream that is a local branch has no remote-tracking ref: the remote's branch of the name stands in, else the commits no remote holds
    const base = [up !== '' ? `refs/remotes/${up}` : '', `refs/remotes/${remote}/${target}`].filter((ref) => ref !== '').find((ref) => resolves(ref));
    carries = wip.wipOntoNonWip([{ dst: target, subjects: lines(subjectLog(base, `refs/heads/${target}`)) }]) !== null;
  }
  return carries;
}

// Each branch the push sends to, with the subjects of the commits its remote lacks.
function pushedSubjects(wip: WipModule, { resolves, lines, unread }: Reads, argv: string[], at: { branch: string, upBranch: string | null, remotes: string[], remote: string, chained: boolean }): Array<{ dst: string, subjects: string[] }> {
  const found = wip.pushTargets(argv, at.branch, at.upBranch, at.remotes);
  const refs = found.kind === 'all' ? lines(['for-each-ref', '--format=%(refname:short)', 'refs/heads']).map((name) => ({ src: name, dst: name })) : found.targets;
  const targets: Array<{ dst: string, subjects: string[] }> = [];
  for (const { src, dst } of refs) {
    if (src !== 'HEAD' && resolves(`refs/tags/${src}`)) continue;
    // a branch an earlier call of the command makes does not exist yet: it starts at HEAD
    let from = src;
    if (!resolves(`${src}^{commit}`)) {
      if (!at.chained) unread(new Error(`the pushed source ${src} does not resolve`));
      from = 'HEAD';
    }
    const held = `refs/remotes/${at.remote}/${dst}`;
    targets.push({ dst, subjects: lines(subjectLog(resolves(held) ? held : undefined, from)) });
  }
  return targets;
}

// The wip push check (wip-push-gate design, 2026-12-12): a push whose commits hold a subject opening `wip:` is refused when its
// destination is not a wip/ branch, receipt or not. It reads each literal `git push` of the command with git's own range
// (the commits the remote lacks), and a history mover or branch maker chained ahead of a push that names a wip branch is
// refused too, since the push is judged before the command runs. The words come from the command's text, so every git read
// is an argv spawn with `--end-of-options` after the pseudo-options, never a shell string. A git read that fails refuses the push;
// a missing helper file reads nothing.
export function refuseWipPush(ctx: UngatedCommitContext): void {
  let wip: typeof import('./guard-ungated-commit-wip.mts');
  let consts: typeof import('./guard-ungated-commit-wip-constants.mts');
  try {
    wip = require('./guard-ungated-commit-wip.mts') as typeof wip;
    consts = require('./guard-ungated-commit-wip-constants.mts') as typeof consts;
  } catch { return; }
  const unread = (e: unknown): never => {
    refuseTimedOut(e, ctx.payload, PUBLISH_VERB.push);
    blockCall(ctx.payload, 'route', consts.WIP_UNREAD_TEXT, consts.WIP_UNREAD_ROUTE);
    throw e;
  };
  for (const push of ctx.calls.filter((c) => c.sub === 'push' && !c.opaque)) {
    if (pushDry(push.argv || [])) continue;
    const before = ctx.calls.filter((c) => c.at < push.at);
    // One refusal for every chained mover: the push is judged before the command runs, so it cannot read what the mover brings in.
    const refuseMover = (mover: { sub: string | null }, why: string): void => {
      global.BLOCK_DETAIL = { branch: consts.WIP_MOVER_BRANCH };
      blockCall(ctx.payload, 'route',
        `Blocked: git push - the git ${mover.sub} before it in this command ${why}, and this hook judges the push as the repository stands before the command runs, so it cannot read what the ${mover.sub} brings in.`,
        `run the git ${mover.sub} alone, then push in its own command, so the push reads what the move brought in`);
    };
    for (const mover of before) {
      const makes = HISTORY_MOVER.has(mover.sub) || consts.REF_MOVERS.includes(String(mover.sub)) || consts.BRANCH_MAKERS.includes(String(mover.sub));
      if (makes && wip.moverNamesWip(mover.argv || [])) refuseMover(mover, 'names a wip branch');
    }
    const reads = gitReads(ctx, ctx.callDir(push), unread);
    const { run, lines } = reads;
    let branch = '';
    try { branch = run(['rev-parse', '--abbrev-ref', 'HEAD']); } catch (e) { unread(e); }
    let upstream = '';
    try { upstream = run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']); } catch (e) { if (gitTimedOut(e)) unread(e); }
    const remotes = lines(['remote']);
    const named = wip.pushPositionals(push.argv || [])[0];
    // A positional remote wins over --repo (git's own rule); with neither, the upstream's remote.
    const remote = (named !== undefined && remotes.includes(named) ? named : wip.repoFlagValue(push.argv || []) ?? remotes.find((r) => upstream.startsWith(`${r}/`))) ?? 'origin';
    const upBranch = upstream.startsWith(`${remote}/`) ? upstream.slice(remote.length + 1) : null;
    // A switch or checkout that moves HEAD ahead of the push: refused when HEAD starts on a wip/ branch, or when the branch it moves to holds a wip: commit.
    for (const mover of before.filter((c) => wip.movesHead(c.sub, c.argv || [], wip.isWipBranch(branch)))) {
      if (carriesWip(wip, reads, mover.argv || [], branch, remote)) refuseMover(mover, 'moves HEAD');
    }
    const targets = pushedSubjects(wip, reads, push.argv || [], { branch, upBranch, remotes, remote, chained: before.length > 0 });
    const hit = wip.wipOntoNonWip(targets);
    if (hit) {
      global.BLOCK_DETAIL = { branch: consts.WIP_ONTO_BRANCH };
      blockCall(ctx.payload, 'route', wip.wipOntoText(hit), consts.WIP_ONTO_ROUTE);
    }
  }
}
