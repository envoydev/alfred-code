// guard-ungated-commit-runs-1.mts - the steps of the gate in the order its `main` runs them: the acts a call names, the repository they run in, the
// review words, whether a publish is gated, and the bar and receipt of a commit. Each takes the call's context first and fills it.
// A part of guard-ungated-commit-command.mts. It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Call, CommitMatch, ForgeAct, ForgeLib, Prelude, PublishMatch, ShellWrites } from './guard-ungated-commit-types.mts';
import { blockCall, refuseTimedOut } from './guard-ungated-commit-block.mts';
import { CONSENT_PR, CONSENT_VERB } from './guard-ungated-commit-consent-constants.mts';
import { HISTORY_MOVER, MCP_COMMIT_TOOL, NEVER } from './guard-ungated-commit-constants.mts';
import { commitArgs, createdPr, createdRelease, mcpCommitCall, pushDry } from './guard-ungated-commit-git-words.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';
import type { PublishVerb, UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { actText, pushAlone, unopenedAt, xargsReplaces } from './guard-ungated-commit-shape.mts';
import { forgeVerb } from './guard-ungated-commit-verbs.mts';
import { git, topOf } from './guard-ungated-commit-git.mts';
import { pushNamesOtherRefs } from './guard-ungated-commit-push.mts';
import { barSet } from './guard-ungated-commit-bar.mts';
import { wipPassBranch, wipPassRow } from './guard-ungated-commit-wip-pass.mts';
const require = createRequire(import.meta.url);

// What the call does: its git calls, and the commit, the publish, the pull request and the release among them.
export function readActs(ctx: UngatedCommitContext): void {
  ctx.sw = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts') as unknown as ShellWrites;
  // A git ALIAS runs another git command - or, with `!`, a shell command - and git resolves it before it runs: `git ci -m
  // x` with `alias.ci = commit` committed ungated on every tree (2.1.6 review T20). A script handed to a shell - `sh -c
  // '...'` (an alias's included), a literal piped to `sh`, a heredoc into it, `eval '...'`, a script FILE a shell runs -
  // runs as shell too (review re-verify N2 / N4, re-verify 2 R2-M5 / R2-m2). shell-writes.mts is the one home of that reader
  // (`gitText`, shared with the force-push and rm guards, seam M3): aliases expanded, every carried script joined after a
  // newline, one scan budget (hook-prelude.mts) bounding the whole read. What it leaves unread gates as a commit and as a
  // push, never passes (re-verify 3 R3-m4; the push since the seventh fuzz pass): `unreadAt` names a call whose alias could not be read, and any text the budget or the
  // depth stopped in when what is left names git at all.
  ctx.gitCwd = ctx.payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  ctx.gitRead = ctx.sw.gitText(String((ctx.payload.tool_input || {}).command || ''), ctx.gitCwd);
  ctx.command = ctx.gitRead.command;
  ctx.parsed = ctx.gitRead.parsed;
  ctx.calls = ctx.gitRead.calls.map((c) => (c.sub === 'stage' ? { ...c, sub: 'add' } : c)); // `git stage` is git's own name for add
  // An alias made on the command line that the reader did not expand (`-c alias.zq.command='commit' zq`, `--config-env=alias.x=V`) may run anything,
  // so nobody can read that call. One it did expand stands under the command it names.
  const madeAlias = (c: Call): boolean => {
    const name = `alias.${String(c.sub).toLowerCase()}`;
    return [...(c.config || []), ...(c.configEnv || [])].some((v) => [`${name}=`, `${name}.command=`].some((key) => String(v).toLowerCase().startsWith(key)));
  };
  ctx.calls = ctx.calls.map((c) => (madeAlias(c) ? { ...c, opaque: true } : c));
  ctx.bareText = null; // the command with heredoc bodies and comments blanked, positions kept
  // A commit dry run commits nothing (R3-m7). A git call whose SUBCOMMAND is not a plain literal - `git $C`,
  // `git $(echo commit)` - cannot be judged at all, and reading it as 'not a commit' is what an obfuscation leans on, so it
  // gates like a commit; so does a call the reader left unread (above).
  ctx.commitCall = ctx.calls.find((c) => c.sub === 'commit' && !commitArgs(c.argv).flags.has('--dry-run'));
  // A runtime spawning `git commit`, a `commit-tree` / `update-ref` pair and `rebase --exec` are not read (complexity
  // stage 1 B8: 0 fires in 442 sessions).
  const opaqueCall = ctx.commitCall ? null : ctx.calls.find((c) => c.opaque);
  const mcpCommit = !ctx.commitCall && MCP_COMMIT_TOOL.test(String(ctx.payload.tool_name || '')) ? mcpCommitCall(ctx.payload.tool_input) : null;
  ctx.commitMatch = ctx.commitCall ? { index: ctx.commitCall.at, call: ctx.commitCall, opaque: false }
    : mcpCommit ? { index: 0, call: mcpCommit, opaque: false }
      : opaqueCall ? { index: opaqueCall.at, call: opaqueCall, opaque: true }
        : ctx.gitRead.unreadAt >= 0 ? { index: ctx.gitRead.unreadAt, call: null, opaque: true } : null;
  // The publish half is on by default and switched off per install for a repo whose remote already
  // gates the branch (protection rules, a required review): `guard-ungated-commit:push` in ALFRED_CODE_HOOKS_OFF, or the old
  // ALFRED_CODE_PUSH_GATE=0 for the 2.x line (hook-prelude.mts partOff).
  const PUSH_GATE_ON = !(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).partOff('guard-ungated-commit', 'push'); } catch { return ctx.envOf(process.env, 'PUSH_GATE') === '0'; } })();
  ctx.publishMatch = null;
  ctx.askMatch = null;
  ctx.forgeLib = null;
  // With no forge reader nothing judges a merge, so the gate throws: the dispatcher asks, and an MCP row's onFailure refuses. So does a
  // reader that throws on a call, below. The publish half alone reads with it.
  if (PUSH_GATE_ON) ctx.forgeLib = require(path.join(import.meta.dirname, 'forge.mts')) as typeof import('./forge.mts') as unknown as ForgeLib;
  ctx.isMcpCall = /^mcp__/.test(String(ctx.payload.tool_name || ''));
  if (PUSH_GATE_ON) {
    const known = (r: ForgeAct | null) => r && r.strength === 'known' && ctx.forgeLib?.PUBLISH.has(r.concept);
    if (ctx.isMcpCall) {
      const r: ForgeAct | null = ctx.forgeLib && ctx.forgeLib.classify(ctx.payload);
      const act = `${String(ctx.payload.tool_name).replace(/^mcp__/, '')} ${JSON.stringify(ctx.payload.tool_input || {}).slice(0, 120)}`;
      if (ctx.forgeLib && known(r)) ctx.publishMatch = { index: 0, call: null, git: false, act, forge: (r as ForgeAct) };
      else if (r && r.strength === 'unknown') ctx.askMatch = { ...r, act };
    } else {
      const push = ctx.calls.find((c) => c.sub === 'push');
      // A git call whose subcommand the shell builds (`git $S`, `xargs git` fed its words) may be a push: with no literal
      // push in the command it is the gate's act, never a dry run or one with nothing ahead (the sixth review, 2026-11-05).
      let hidden = push ? null : ctx.calls.find((c) => c.opaque || (c.xargs && (!c.sub || xargsReplaces(ctx, c))));
      if (!push && !hidden) {
        // a git substitution the reader never opened, else text naming git it left unread (the seventh fuzz pass: a quote in
        // an arithmetic scan hid a push zsh runs; with nothing to commit the commit half passed it)
        let u = unopenedAt(ctx, true);
        if (u < 0) u = ctx.gitRead.unreadAt;
        if (u >= 0) hidden = { at: u, stop: Math.min(ctx.command.length, u + 80), sub: null, argv: [], dirs: [], config: [], configEnv: [], gitDir: null, workTree: null, opaque: true, xargs: false };
      }
      let acts: ForgeAct[] = [];
      if (!push && ctx.parsed && ctx.forgeLib) acts = ctx.forgeLib.classifyCommand(ctx.command, ctx.gitCwd, { parsed: ctx.parsed });
      const pub = acts.find(known);
      const spanText = (r: ForgeAct) => ctx.command.slice(r.at, r.end).trim().replace(/\s+/g, ' ');
      // Opening a change request from a CLI pushes the current branch when no remote holds it (`gh pr create`: 'a prompt will
      // ask where to push the branch', and `--dry-run` 'May still push git changes' - cli.github.com/manual/gh_pr_create;
      // `glab mr create --push`), so it is a publish where it can push - judged below by the branch, as a push is - unless
      // the call names the head it opens from (`--head`, `-H`, `--source-branch`) without `--push`. Audit 2026-10-30, the
      // hooks report's threat table: `gh pr create` was not gated.
      const pushesHead = (text: string) => /(?:^|\s)--push(?:\s|$)/.test(text) || !/(?:^|\s)(?:--head|-H|--source-branch)(?:[=\s]|$)/.test(text);
      const create = ctx.forgeLib?.CONCEPTS.CREATE;
      const opens = !push && !pub && create !== undefined ? acts.find((r) => r.strength === 'known' && r.concept === create && r.transport === 'shell' && pushesHead(spanText(r))) : null;
      if (push) ctx.publishMatch = { index: push.at, call: push, git: true, act: actText(ctx, push) };
      else if (hidden) ctx.publishMatch = { index: hidden.at, call: hidden, git: true, act: actText(ctx, hidden), hidden: true };
      else if (pub) ctx.publishMatch = { index: (pub.at as number), call: null, git: false, act: spanText(pub), forge: pub };
      else if (opens) ctx.publishMatch = { index: (opens.at as number), call: null, git: false, act: spanText(opens), forge: opens, opens: true };
      else {
        const unknown = acts.find((r) => r.strength === 'unknown');
        if (unknown) ctx.askMatch = { ...unknown, act: spanText(unknown) };
      }
    }
  }
  // Task 4b: the forge publish acts chained after a push (`git push && gh pr merge 4`). The push is the act selected above, so
  // these are read here once - each needs the receipt even when the push itself moves nothing, and each merge gets its own
  // unseen-head check.
  ctx.chainedPublish = [];
  const forgeLib = ctx.forgeLib;
  if (ctx.publishMatch && ctx.publishMatch.git && forgeLib && forgeLib.classifyCommand)
    ctx.chainedPublish = forgeLib.classifyCommand(ctx.command, ctx.gitCwd, { parsed: ctx.parsed }).filter((a) => a && a.strength === 'known' && forgeLib.PUBLISH.has(a.concept));
  // The pull request a call opens, whether or not it can push (`--head` names a branch a remote holds).
  ctx.createsPr = PUSH_GATE_ON && ctx.forgeLib ? createdPr(ctx.forgeLib, { mcp: ctx.isMcpCall, payload: ctx.payload, command: ctx.command, cwd: ctx.gitCwd, parsed: ctx.parsed }) : null;
  ctx.createsRelease = PUSH_GATE_ON && !ctx.isMcpCall ? createdRelease(ctx.command, ctx.parsed) : '';

  // Every `git add` in the command: what a commit after it takes in, for the staged-diff scan and the receipt count.
  ctx.addCalls = ctx.calls.filter((c) => c.sub === 'add');
}

// The repository the first of the acts runs in.
export function resolveRepo(ctx: UngatedCommitContext): void {
  // Resolve the repo the act actually runs in: a `cd <sibling> && git commit` or a
  // `git -C <sibling> push` executes in a DIFFERENT repo than this hook's default root,
  // so the diff/receipt checks below would silently judge the wrong tree (measured: a
  // cross-repo commit's ledger cwd named the home repo while the commit ran in the sibling).
  // Git Bash / MSYS spell a Windows path in POSIX MOUNT form (`/c/Users/...`, `/cygdrive/c/...`),
  // which node on win32 resolves against the CURRENT drive instead - the same falsehood that made
  // the cross-project guard block a session's own temp cleanup. Translate before resolving; off
  // Windows the spelling is a real POSIX path and is never touched.
  // The shell's own cwd is where git starts: a session working in a git worktree of its project keeps
  // CLAUDE_PROJECT_DIR on the main checkout, so anchoring there judged the main tree's diff and let a
  // worktree commit through ungated whenever main was clean (measured on 2.1.283).
  ctx.projectDir = process.env.CLAUDE_PROJECT_DIR || '';
  // The directory a git call runs in: its piece's cwd moved by every cd before it there (PowerShell's Set-Location and
  // Push-Location too), then the call's own `-C` chain - read the same way for the commit's set and the scan
  // (2.1.6 review B1). A cd the guard cannot follow (`cd $DIR`) leaves the piece's own cwd.
  // A folder that is not on disk (`cd nodir; git commit`) leaves the shell where it stands.
  ctx.callDir = (call) => { const dir = ctx.gitRead.callDir(call); return dir && !fs.existsSync(dir) ? ctx.gitCwd : dir; };
  // the FIRST of the acts anchors the repo - everything before it moved the cwd
  const firstAct = (([ctx.commitMatch && (ctx.commitMatch.call || { at: ctx.commitMatch.index, dirs: [] }),
    ctx.publishMatch && (ctx.publishMatch.call || { at: ctx.publishMatch.index, dirs: [] }), ctx.createsPr && { at: ctx.createsPr.at, dirs: [] }, ctx.addCalls[0],
    !ctx.commitMatch && !ctx.publishMatch && !ctx.createsPr && ctx.createsRelease && { at: 0, dirs: [] }].filter(Boolean) as Array<{ at: number }>).sort((a, b) => a.at - b.at)[0] as { at: number });
  ctx.root = ctx.callDir(firstAct);
  ctx.gitTop = topOf(ctx, ctx.root);
  if (ctx.projectDir && ctx.gitTop && ctx.gitTop === topOf(ctx, ctx.projectDir)) ctx.root = ctx.projectDir;
  else if (ctx.gitTop) ctx.root = ctx.gitTop;
  if (ctx.commitMatch && !ctx.gitTop) refuseUnreadRepo(ctx);
}

// Outside a repository, or one with no work tree, the commit fails in git as well and passes here. Any other failed read (no git, a timeout, 'dubious
// ownership', a broken config) leaves the commit unjudged, so it is refused.
function refuseUnreadRepo(ctx: UngatedCommitContext): void {
  let why = 'it named no work tree';
  try {
    const [program, argv, opts] = ctx.gitSafe(['rev-parse', '--show-toplevel'], { cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync(program, argv, { ...opts, env: { ...(opts.env || process.env), LC_ALL: 'C' }, windowsHide: true });
  } catch (e) {
    refuseTimedOut(e, ctx.payload, undefined, ctx);
    why = (String((e as { stderr?: unknown }).stderr || '').trim() || (e as Error).message).split('\n')[0] as string;
  }
  if (/not a git repository|must be run in a work tree/i.test(why)) return;
  blockCall(ctx.payload, 'route', `Blocked: git commit - \`git rev-parse --show-toplevel\` failed in ${ctx.root}, so the commit cannot be judged: ${why}.\nFix what git reports, or ask the user to run the commit themselves.`,
    'fix what git reports, then run the commit again');
}

// The words that name a review, from hook-prelude.mts, each with what stands in for it on an older copy.
export function loadReviewWords(ctx: UngatedCommitContext): void {
  // Global copies of the act verb patterns, each reset by its reader before a scan.
  ctx.ACT_SCANNERS = [CONSENT_VERB, CONSENT_PR].map((re) => new RegExp(re.source, `${re.flags.replace('g', '')}g`));

  // The SESSION's transcript, streamed once and shared by the checks that need it. A fixed 256KB tail missed a verify
  // Skill call 265KB-1.33MB back and told three sessions 'no Skill call ran in this session' (audit 2026-10-10, sessions
  // 5e550061, 5e550024 x2, 5e550040); a receipt's evidence can sit anywhere in the session, so the whole file is read, line
  // by line, newest 64MB at most (a work count, never time). One pass collects what the checks ask: whether a Skill ran,
  // every AskUserQuestion option label the assistant wrote, and the user's own typed turns.
  // A skill's bare name, a review's kind whatever its spelling, and the words that make a skill or a seat a review live in
  // hook-prelude.mts since 2026-10-22, shared with the session-start guard that snapshots a review this guard judges. With
  // the prelude missing, or older than this hook, no review is seen - every check that needs one refuses, a carried review
  // or the user's waiver still passes - where a throwing load let every commit and push through (the dispatcher fails a
  // throwing guard open; review 2026-10-23).
  const reviewWords = ((() => { try { return prelude(); } catch { return {}; } }) as () => Partial<Prelude>)();
  ctx.bareSkill = reviewWords.bareSkill || ((s) => String(s || '').trim().toLowerCase().replace(/^[\w-]+:/, '').replace(/^alfred-/, ''));
  ctx.reviewKind = reviewWords.reviewKind || (() => null);
  ctx.outcomeParts = reviewWords.outcomeParts || (() => []);
  ctx.reviewsMet = reviewWords.reviewsMet || ((name) => [ctx.bareSkill(name)]);
  ctx.reviewsAsked = reviewWords.reviewsAsked || ((name) => [ctx.reviewKind(name)].filter(Boolean));
  ctx.reviewsRead = reviewWords.reviewsRead || (() => []);
  ctx.REVIEW_SKILL = reviewWords.REVIEW_SKILL || NEVER;
  ctx.REVIEW_SEAT = reviewWords.REVIEW_SEAT || NEVER;
  ctx.reviewTargets = reviewWords.reviewTargets || (() => []);
  ctx.reviewCovers = reviewWords.reviewCovers || (() => false);
  ctx.briefTargets = reviewWords.briefTargets || (() => []);
  ctx.REVIEW_PROOF = reviewWords.REVIEW_PROOF || { findings: NEVER, outcome: NEVER };
  ctx.reviewProof = reviewWords.reviewProof || (() => 'findings');
  ctx.readReviewSnapshots = reviewWords.readReviewSnapshots || (() => []);
  ctx.heldByReview = reviewWords.heldByReview || (() => false);
}

// Does this publish need the receipt, and which act does a refusal name?
export function decideGated(ctx: UngatedCommitContext, publish: PublishMatch, act: PublishVerb): void {
  // a dry run publishes nothing (the push's own argv), and neither does a push with nothing ahead of its upstream - each
  // only as the command's one act (pushAlone)
  const dryRun = publish.git && !publish.hidden && pushDry((publish.call as Call).argv);
  const alone = publish.git && pushAlone(ctx, publish.call, dryRun);
  let ahead = true;
  if (publish.git) {
    try { ahead = git(ctx, 'log @{u}..HEAD --oneline').length > 0; } catch { ahead = true; } // no upstream = a new branch, which publishes
    // `ahead` is read BEFORE the command runs, so a history mover chained ahead of the push - `git commit -am x && git push`,
    // `git merge feature && git push` - publishes what it makes on a branch level with upstream now (audit 2026-10-08: both
    // replayed exit 0 with no receipt). A mover, or a git call the reader could not judge, before the push counts as ahead.
    if (!ahead && ctx.calls.some((c) => c.at < publish.index && (HISTORY_MOVER.has(c.sub) || c.opaque))) ahead = true;
    if (!ahead && pushNamesOtherRefs(ctx, (publish.call as Call).argv || [])) ahead = true;
    if (publish.hidden) ahead = true;
  } else if (publish.opens) {
    // a change request pushes only what no remote holds: ahead of its upstream, or - with none set - no remote branch of
    // its name holding HEAD (`git push origin feat` sets no upstream); a detached HEAD or a git it cannot read counts
    try {
      let up = null;
      try { up = git(ctx, 'log @{u}..HEAD --oneline'); } catch { up = null; }
      if (up !== null) ahead = up.length > 0;
      else {
        const branch = git(ctx, 'rev-parse --abbrev-ref HEAD');
        const holders = git(ctx, 'for-each-ref --contains HEAD refs/remotes').split('\n').map((l) => (l.split('\t').pop() as string).trim());
        ahead = branch === 'HEAD' || !holders.some((ref) => ref.startsWith('refs/remotes/') && ref.endsWith(`/${branch}`));
      }
    } catch { ahead = true; }
    if (!ahead && ctx.calls.some((c) => c.at < publish.index && (HISTORY_MOVER.has(c.sub) || c.opaque))) ahead = true;
  }
  // the lead act publishes, or a forge publish act chained behind a push that moves nothing does (Task 4b)
  // the gate lets a dry run or a push with nothing ahead out only as the command's one act (pushAlone)
  // 'Nothing ahead' is git's own answer, not HEAD against a local @{u} (the seventh review, 2026-11-05: push.default=matching,
  // a remote's push refspec, a local upstream or a stale tracking ref published with no receipt): the lone push's words as
  // a dry run (forge.mts pushWouldMove); a move, an error or no answer counts as ahead.
  if (publish.git && alone && !dryRun && !ahead) {
    let moves = null;
    try { moves = ctx.forgeLib ? ctx.forgeLib.pushWouldMove((publish.call as Call).argv, ctx.gitCwd) : null; } catch { moves = null; }
    if (moves !== false) ahead = true;
  }
  const leadMoves = !dryRun && ahead;
  const leadPublishes = leadMoves || (publish.git && !alone);
  ctx.gated = leadPublishes || ctx.chainedPublish.length > 0;
  ctx.actOf = (a: ForgeAct) => forgeVerb(ctx, a);
  ctx.shown = leadPublishes || !ctx.chainedPublish.length ? act : ctx.actOf((ctx.chainedPublish[0] as ForgeAct));
  ctx.pushReceiptRead = null;
}

// Every merge the call lands, for the unseen-head check.
export function findMerges(ctx: UngatedCommitContext, publish: PublishMatch, act: PublishVerb): void {
  // A merge lands the CHANGE's head, not this checkout's: the receipt's head: must be that head or a descendant of it
  // (forge.mts unseenHead - read with plain git, so on every forge and transport; no change ref or no network leaves the
  // local-HEAD rule above standing). The atomic receipt in the command is the newest, then the file.
  // Every merge in the command: the lead act, and each chained behind a push (Task 4b).
  // Every merge the command names, whatever leads it (the seventh review: `gh pr merge 3 && gh pr merge 4` judged the lead
  // alone): an MCP call's own act, else each merge the shell command names.
  ctx.merges = [];
  const forgeLib = ctx.forgeLib;
  if (forgeLib && ctx.isMcpCall) {
    if (publish.forge && publish.forge.concept === forgeLib.CONCEPTS.MERGE) ctx.merges = [{ m: publish.forge, at: publish.index, shown: act }];
  } else if (forgeLib) {
    let named: ForgeAct[] = [];
    try { named = forgeLib.classifyCommand(ctx.command, ctx.gitCwd, { parsed: ctx.parsed }) || []; } catch { named = []; }
    ctx.merges = named.filter((a) => a && a.strength === 'known' && a.concept === forgeLib.CONCEPTS.MERGE).map((a) => ({ m: a, at: a.at, shown: ctx.actOf(a) }));
  }
}

// The hidden-character class of the staged scan.
export function loadHiddenChars(ctx: UngatedCommitContext): void {
  // Any file may open with a byte-order mark (Visual Studio writes one on a new .cs); past byte 0 it is hidden text.
  ctx.hiddenChars = null;
  try { ctx.hiddenChars = require(path.join(import.meta.dirname, 'hidden-chars.mts')) as typeof import('./hidden-chars.mts'); } catch { /* a copy that runs before it lands scans without the class */ }
}

// A scratch commit and a wip/ checkpoint pass here, before the bar is measured.
export function passUnjudgedCommit(ctx: UngatedCommitContext, commit: CommitMatch): void {
  // A SCRATCH commit is no project history: git runs in a checkout other than the project's own, on a DETACHED HEAD, under
  // the temp dir or the harness's scratch root (audit 2026-10-11 SD16, session 5e550009: a throwaway replay commit in a
  // detached scratch worktree was held for the project's receipt). The staged scan (scanStaged in the command file) still ran; a branch, the
  // project's own tree or a path outside the temp roots is gated as before.
  if (commit.call && ctx.gitTop && !(ctx.projectDir && ctx.gitTop === topOf(ctx, ctx.projectDir))) {
    // hook-prelude.mts tempRoots is the one home; the inline list stays for a prelude older than this hook
    const tmpRoots = (() => { try { const r = prelude().tempRoots; if (typeof r === 'function') return r(); } catch { /* an older prelude */ }
      const UID = typeof process.getuid === 'function' ? process.getuid() : null;
      const realOr = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
      return [(require('os') as typeof import('os')).tmpdir(), ...(UID != null ? [`/tmp/claude-${UID}`, `/private/tmp/claude-${UID}`] : [])].map(realOr); })();
    const under = tmpRoots.some((d) => ctx.gitTop === d || ctx.gitTop?.startsWith(d.endsWith(path.sep) ? d : d + path.sep));
    let detached = false;
    if (under) {
      try { execFileSync(...ctx.gitSafe(['symbolic-ref', '-q', 'HEAD'], { cwd: ctx.gitTop, timeout: ctx.gitTimeout(), stdio: 'ignore' })); } catch (e) { detached = !!e && (e as { status?: number }).status === 1; }
    }
    if (under && detached) process.exit(0);
  }
  let wipBranch: string | null = null;
  try { wipBranch = wipPassBranch(ctx); } catch { wipBranch = null; }
  if (wipBranch) { wipPassRow(ctx, wipBranch); process.exit(0); }
}

/** Measures the bar; true where the commit takes nothing the bar counts (nothing at all, or only docs and state files). */
export function measureBar(ctx: UngatedCommitContext): boolean {
  ctx.set = barSet(ctx);
  if (ctx.set.own && !ctx.set.own.count) return true;
  ctx.files = ctx.set.tracked.size;
  ctx.lines = [...ctx.set.tracked.values()].reduce((n, c) => n + c, 0);
  for (const f of ctx.set.untracked) {
    ctx.files += 1;
    if (ctx.files > 2) break; // already past the bar - no need to size the rest
    try { ctx.lines += fs.readFileSync(path.join(ctx.set.top, f), 'utf8').split('\n').filter(Boolean).length; } catch { /* unreadable - the row alone counts */ }
  }
  return ctx.files === 0;
}

// A receipt that holds passes; else the first line of the refusal.
export function settleReceipt(ctx: UngatedCommitContext): void {
  if ((ctx.receipt.waived || ctx.receipt.verified) && !ctx.receipt.problem) {
    // a review skipped for a held tree is said to the user
    if (ctx.heldNote) process.stdout.write(JSON.stringify({ systemMessage: ctx.heldNote }));
    process.exit(0);
  }
  // the review-proof refusals name their branch on the block row, so the after-release read can count each (Optional 2)
  if (ctx.receipt.problem && ctx.receipt.branch) global.BLOCK_DETAIL = { branch: ctx.receipt.branch };
  ctx.head = ctx.receipt.stale
    ? `Blocked: git commit - the gate receipt at ${ctx.receipt.gate} is older than 2h or was written before this session began, and is treated as absent (a stale receipt from an earlier round or another session is not this diff's review).`
    : ctx.receipt.problem ? `Blocked: git commit - the gate receipt at ${ctx.receipt.gate} does not hold: ${ctx.receipt.problem}.` : 'Blocked: git commit on a non-trivial diff without the pre-commit gate receipt.';
}
