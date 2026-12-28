// docs-ctx.mts - the state of one load of docs-command.mts, as one type (the file-splits plan, Rule L).
// docs-session.js loads the engine again for each workspace root a call binds (a ?root= query), and a plain instance beside it, so each load
// keeps its own state: docs-command.mts builds ONE object of this type per load and passes it as the first parameter (ctx) to every part
// function that reads or writes it. A part holds no state of its own. The comment on each field is the one its binding carried.
import type { DomainWatch, StaleRow } from './docs-types.mts';

export type DocsCtx = {
  ROOT: string;
  DOCS_ROOT: string;
  DOCS: string;
  BLOCK_FILE: string;
  BRANCHES: string;
  CEILINGS_REF: string;
  DOMAINS_CACHE: string[] | undefined;
  // watchOf (docs-versioning.mts) reads and parses one domain's watch.json; domainFiles calls it (through notOwnedOf) on
  // every file it lists, so an uncached watchOf is one read per domain per domainFiles call - 5 domains
  // measured at 5 reads per parseRef call, 65 for one lint run. Cached the same way as DOMAINS_CACHE, for
  // the same reason (a process runs one CLI command or one hook event; the docs root does not change
  // underfoot) and cleared by the same resetDomains(), which a fixture that rewrites watch.json after
  // require() must call again to see the new content.
  WATCH_CACHE: Map<string, DomainWatch> | undefined;
  DEADLINE: number | null;
  OUT_OF_TIME: boolean;
  // Six git-state probes - branch, hasGit, tracked, isShallow, mainlineRefs, isMainline - are re-derived by every
  // caller (autoPromote, refreshBaseMeta, status, lint and loadWatch each ask again). A process runs one CLI command
  // or one hook event and nothing here changes underfoot, so the first answer is cached for the rest of the process.
  BRANCH_CACHE: string | null | undefined;
  // The project's files, for measuring how much a glob covers: git's view when there is a repo (tracked plus untracked,
  // ignored excluded), a walk otherwise.
  FILES: string[] | null;
  // A recomputed domain is never outgrown: its capture rewrites it from the code, and the session close asks for it.
  STALE_ROWS: StaleRow[] | undefined;
  // The RAW git fact: are the doc files committed? Only two callers want it - the mode fallback (docsMode in docs-versioning.mts), and the
  // mismatch report, which exists precisely to say that this fact and the declared mode disagree. Everything that
  // DECIDES behaviour asks gitVersioned() instead.
  // Every DOMAIN is probed, never one folder: a watch.json is what makes a domain and nothing requires
  // architecture/ to be one of them, so a project documented in preferences/, awareness/ or decisions/
  // alone is an ordinary shape. Probing architecture/ alone answered 'not committed' for exactly that project -
  // which then wrote per-branch OVERLAYS into a docs root git is versioning, and had `status` call committed
  // docs ignored. ANY tracked domain is enough: the doc text is committed where it matters, and a domain added
  // today but not committed yet must not flip a committed install onto the overlay. No durable domain at all - a fresh
  // project, or a docs root holding only a recomputed quality/ - reads as not tracked, exactly as an absent
  // architecture/ did: a recomputed domain casts no vote, here or in keptOutOfGit (docs-versioning.mts).
  TRACKED_CACHE: boolean | undefined;
  // Does git ignore the docs root? Asked of `<root>/` with the trailing slash: git answers check-ignore for a path that
  // does not exist yet (a fresh project), but a directory-only pattern ('.alfred/docs/') matches the bare name only
  // once the folder exists - the slash makes it match before. Relative to the project root, so a symlinked absolute
  // spelling can never read as 'outside the repository'.
  IGNORED_CACHE: boolean | undefined;
  // ONE resolver, cached with the other git-state probes: a process runs one CLI command or one hook event, and
  // neither the environment nor the index changes underfoot. Without a repo nothing is versioned at all (status reports
  // 'none') and the fallback stays the 'local' it always was, so no path that reads the mode changes there.
  MODE_CACHE: string | undefined;
  HAS_GIT_CACHE: boolean | undefined;
  // Every mainline ref that actually exists here: the local branches, their origin/<name> remote-tracking twins,
  // and origin/HEAD's target. A git-flow repo (work on develop, origin/HEAD -> main) has several of these, and
  // they can be commits apart - a stale local mainline must never be the nearest candidate just because it is
  // local, so a branch cut from the remote-tracking ref is measured against that ref too.
  MAINLINE_REFS_CACHE: string[] | undefined;
  // Every local branch and its tip, in one call: an overlay is looked up here once per process rather than costing a
  // rev-parse each, and the live branch set (liveBranches in docs-repo.mts) reads the same answer.
  // Null where git gave no answer, which is not 'no branches'.
  TIPS_CACHE: Map<string, string> | null | undefined;
  // Where the project sits in its repository: '' at the top, 'pkg/' for a package of a monorepo (repoPrefix in docs-read.mts).
  PREFIX_CACHE: string | undefined;
  SHALLOW_CACHE: boolean | undefined;
  WIDTH: Map<string, number>;
  // Which covered files moved since the section was captured. Works in both modes: a feature branch outruns its docs
  // whether they are committed or not. A file the section was written together with is excused while its content is
  // still what the section saw.
  DIFFS: Map<string, string | null>;
  ADDED: Map<string, string[]>;
  MAINLINE_CACHE: Map<string, boolean>;
  // Ancestry cannot change under a single command or hook event, and the same pair is asked about by autoPromote,
  // status and prune in turn, so each answer is paid for once.
  ANCESTRY: Map<string, boolean>;
  // Is this a commit the repo actually has? A recorded fork point can name one it does not - pruned, re-cloned,
  // hand-edited - and then `head !== base` is true by accident and every measurement from it is fiction.
  COMMITS: Map<string, boolean>;
  // The merge-commit proof (mergedInto in docs-promote.mts) is not enough on its own. A branch that only caught UP with mainline sits on a mainline commit,
  // and that commit becomes somebody's SECOND parent the moment another mainline ref merges the branch it sits on
  // (develop released into main, the shape this repo itself uses) - so the merge commit would name a branch that
  // committed nothing. A commit on a mainline ref's own first-parent chain is mainline's work, never a branch's.
  // Memoised: each walk is O(commits since the fork point), and mergedBranches runs twice in one session start
  // (autoPromote, then status), asking about the same few tips each time.
  FIRST_PARENT: Map<string, boolean>;
};
