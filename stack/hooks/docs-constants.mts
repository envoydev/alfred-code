// docs-constants.mts - the named values of the docs engine: the file and domain names, the marker patterns, the caps, the windows and the git limits.
// Part of the docs engine, copied beside docs-command.mts (HOOK_ENGINES): values only, no state and no call, so every part may import it.
// The architecture map's home (the capture-awareness merge, 2026-10-29): awareness/ARCHITECTURE-AWARENESS.md and its
// ARCHITECTURE-ORIENTATION-AWARENESS.md, or - in an install /alfred-code:update has not moved yet, a first-look one
// included - architecture/ARCHITECTURE.md and ORIENTATION.md, the legacy home. Both spellings stay readable for the skew window: the core
// updates itself before the update moves a project's docs.
export const MAP_DOMAINS = ['awareness', 'architecture'];
export const MAP_KEYS = ['ARCHITECTURE', 'ARCHITECTURE-AWARENESS'];
export const BLOCK_KEYS = ['ORIENTATION', 'ARCHITECTURE-ORIENTATION-AWARENESS'];
// A domain is a top-level folder under the docs root holding a watch.json. Convention, not a registry:
// adding one needs no engine change. A dotted folder is never a domain - .branches is state, not docs.
// 'references' and 'history' are reserved and never a domain either: every domain owns a subfolder by
// each name, so a domain sharing that name would make a bare ref's leading segment ambiguous between
// the two.
// The list is cached like the git-state probes beside it (domains() in docs-repo.mts): parseRef asks for it on every bare
// reference, and the docs root does not gain a domain mid-process. resetDomains() is the escape hatch a fixture needs when it
// adds a domain after the module was already required.
// 'memory' is Claude Code's own memory under docs mode (memory P3).
export const RESERVED_DOMAIN_NAMES = new Set(['references', 'history', 'memory']);
export const MAINLINE = ['develop', 'main', 'master', 'trunk'];
export const MAX_SECTION_CHARS = 6000;
// The architecture map's register of deliberate shortcuts, and the stamp line every doc the architecture capture writes
// opens with (capture-awareness references/architecture-doc-shapes.md) - both read by lint.
export const KNOWN_CEILINGS = 'known-ceilings';
export const CAPTURE_STAMP = /^[\s>*_`]*Captured:\s*\S+@[0-9a-f]{4,}/m;
// A domain whose sections cover no files by design: the user's preferences (/capture-preferences) do not drift with
// the code, so no section owes a `covers` line and none is ever outgrown.
export const COVERLESS_DOMAINS = new Set(['preferences']);
// One capture's write pass: a file written within this span of the map itself (its map file, which every capture
// rewrites) was written by the same run.
export const WRITE_PASS_MS = 2 * 3600 * 1000;
export const SHOW_CHARS = 14000;
export const BLOCK_BYTES = 4096;
export const ID = /<!--\s*id:\s*([\w.-]+)\s*-->/i;
export const STAMP = /<!--\s*captured:\s*([0-9a-f]{7,64})(?:\s+with:\s*([^>]*?))?\s*-->/i;
export const COVERS = /<!--\s*covers:\s*([^>]*?)\s*-->/i;
export const HISTORY = /<!--\s*orient:\s*history\s*-->/i;
// The first-look scan (scan-evidence.js --orientation) writes the orientation block with this marker before any capture
// exists. It describes the tree from manifests only, so every reader treats it as stale by definition: status and
// stale say so, and the session hook pushes it with that warning, until the architecture capture replaces the file.
export const PROVISIONAL = /provisional - replaced by the architecture capture/i;
// The lines docs-session.js wraps around the block on every push. A copy pasted INTO the block file reached every
// session twice (deep hooks review 2026-10-16), so the hook drops such a line and lint names it.
export const HOOK_FOOTER = /^\s*(?:How this project is documented - read this before|The docs live under `|`[^`]*\bwhere <path>` names the sections covering a file|For a specific symbol the CODE wins)/;
export const COMMENT = /^\s*<!--.*-->\s*$/;
export const STOP = new Set(['test', 'tests', 'common', 'features', 'endpoints', 'endpoint', 'src', 'file', 'class', 'async', 'http', 'json', 'with', 'from', 'this', 'that', 'into', 'over', 'core', 'main', 'code']);
// The bounds the engine's readers keep.
export const META_LINES_MAX = 8; // comment lines read as a section's meta under its heading
export const NARROW_CAP_MIN_FILES = 40; // a glob spanning more files than this, or than the share below, is about an area
export const NARROW_CAP_SHARE = 0.03;
export const PROMOTED_TAIL = 100; // rows of promoted.jsonl read: nobody prunes that ledger, so only its tail can be recent
export const CAPTURE_FILES_MAX = 40; // changed files a capture stamp hashes
export const HEAD_SNIFF_CHARS = 600; // the head of a doc read for the history and capture-stamp markers
export const BRANCH_FILES_MAX = 200; // committed files a branch's landing evidence records
export const DAY_MS = 86400000;
export const ORPHAN_OVERLAY_DAYS = 30; // an overlay no live or merged branch names is swept once it is this old
export const SNAPSHOT_DIRS_MAX = 20000; // folders a session snapshot records
export const SHOWN_COMMITS_MAX = 500; // commits one `git show --name-only` reads
export const CEILING_ROW_CHARS = 160; // characters of a ceilings row the CLI prints

// THE TIME BUDGET (card items 1, 2 and 9, the 2026-11-22/23 sessions): a hook caller sets an absolute deadline, and every
// git call after it is skipped while each one before it is cut to the time left - a cold, large checkout cancelled the
// session hook at its 10s limit of then on every start, compaction and Stop, and a cancelled hook sends nothing.
// OUT_OF_TIME says a call was skipped or cut, so the caller drops what git would have decided. With no deadline (the CLI, a
// skill's call) no call is skipped, and one its own timeout cuts still sets it.
export const GIT_TIMEOUT_MS = 5000;
export const MIN_GIT_MS = 100;
// What a merge folded into mainline and nobody has caught up with: the ids promoteLocked wrote into its own ledger
// (promoted.jsonl, beside the overlays) within the last FRESH_FOLD_MS. This is an ENGINE fact rather than a session
// one on purpose - the gate and the `where` command must give the same answer, or a model that checks the docs
// before it edits gets a worse answer than one that does not, which is exactly backwards. The window is this
// stack's own receipt window: a working day later the fold is simply what the docs say. A missing or unreadable
// ledger means nothing is fresh, which is the plain ranking.
export const FRESH_FOLD_MS = 8 * 3600 * 1000;

// U36 (usage audit 2026-11-03): a section with no covers line, in a domain whose sections cover code, was never outgrown
// - a capture written before a module existed read as current for good. Once a commit since its stamp ADDS a file outside
// the data root, it is listed (reason no-covers-new-files). One rev-list call orders the stamps newest first and drops an
// unknown sha; only the newest COVERLESS_SHAS are diffed (`--diff-filter=A <sha> HEAD`). E-batch M8: an added file counts
// only when its TOP-LEVEL folder is missing from the stamp's tree (`ls-tree <sha>`) - U36's claim is folders arriving, and
// any added file listed every coverless section in an active repo for good. 1s for the order, 1.2s per diff and 0.5s per
// tree, so the added work stays under 5s; a failed call lists nothing, today's reading.
export const COVERLESS_SHAS = 2;

// The env keys that can declare the mode, in precedence order. ONE list, and every message about the mode names the key that
// ACTUALLY answered rather than spelling one - a twin reading a different spelling then diverges on this line alone
// instead of on the header, the two status lines and the two mismatch sentences.
export const VERSIONING_KEYS = ['ALFRED_CODE_DOCS_VERSIONING'];
// Past PORCELAIN_CAP paths the ones a watch entry or a source root names are kept first: the cap took the first 2,000 in
// git's order, so 2,000 untracked paths sorting ahead of a new `src/New/Program.cs` cost it its ask (audit 2026-10-08).
export const PORCELAIN_CAP = 2000;
export const CEILINGS_HISTORY = 'known-ceilings-closed.md';
export const CLOSED_CELL_RE = /^\s*\**(?:lifted|closed|resolved|done)\b/i;
// promote is a read-modify-write of the mainline doc file per section, and it deletes the overlay afterwards. Two
// sessions starting on mainline at the same moment (a session start auto-promotes) can each read the file before
// either writes: one promoted section is lost AND both overlays are removed, so that branch's text is gone for
// good. One lock file per docs root, taken with O_EXCL - the loser does nothing and says so rather than racing.
// Only a lock older than LOCK_STALE_MS is broken: a promote of every override of one branch is milliseconds, so a
// minute can only mean a killed process.
export const LOCK_STALE_MS = 60000;
// The source roots where no domain declares any.
export const WATCH_ROOTS = ['src', 'tests'];
// The orientation block is the map's own generated, byte-capped file (BLOCK_FILE, capped at BLOCK_BYTES by
// lint in docs-lint.mts) - unowned by the write path whatever that domain's watch.json says, so no existing watch.json
// needs a notOwned entry added for it. Folded into the SAME glob-matching mechanism a domain's own
// declared list extends, rather than a second hardcoded filename check beside it.
// Narrower than the pre-domain skip this replaces: that one excluded any file literally named
// ORIENTATION.md (the legacy name), in every domain and in references/ or history/ too. A bare glob only matches at a
// domain's own root (see globRe in docs-base.mts), so this now shields architecture's real
// BLOCK_FILE alone. Since the awareness move (2026-10-29) the block sits in awareness/ under its own name, beside two
// files the stack writes once and never sections - the agents inventory and the user's own USER-AWARENESS.md; the
// architecture default stays for an install not yet moved.
export const NOT_OWNED_DEFAULTS: Record<string, string[]> = { architecture: ['ORIENTATION.md'] /* the legacy home */, awareness: ['AGENTS-AWARENESS.md', 'ARCHITECTURE-ORIENTATION-AWARENESS.md', 'USER-AWARENESS.md'] };
export const ADR_FILE = /^(\d+)-[^/\\]+\.md$/;
export const ADR_INDEX = 'DECISIONS.md';
export const INDEX_HEAD = /^\|\s*ADR\s*\|\s*Title\s*\|\s*Status\s*\|\s*$/i;
export const INDEX_RULE = /^\|(\s*:?-{3,}:?\s*\|){3}\s*$/;
// A line git leaves at a conflict it could not merge.
export const CONFLICT_MARKERS = /^(<{7}|>{7})( |$)/m;
// The finish ask quotes a section's first sentence, cut at this many characters: a section that grew to 6000 must not grow the ask with it.
export const QUOTE_CHARS = 200;
// B17: a line holding only a list marker ('1.', '-', '*') has no text to quote: the excerpt takes the first line that does.
export const LIST_MARKER_ONLY = /^\s*(?:[-*+]|\d+[.)])\s*$/;
// ... and a marker that leads text is no part of the sentence: '1. Refunds are processed.' quotes 'Refunds are processed.', not '1.'.
export const LIST_MARKER_LEAD = /^(?:[-*+]|\d+[.)])\s+/;
export const GIT_OUTPUT_MAX = 64 * 1024 * 1024; // ls-files on a big tree passes Node's 1MB default
// What a call of the no-covers check may take (COVERLESS_SHAS): the order of the stamps, each diff, each tree.
export const STAMP_ORDER_MS = 1000;
export const ADDED_DIFF_MS = 1200;
export const STAMP_TREE_MS = 500;
export const STAMP_SHA_MIN = 7; // the shortest hash STAMP reads
export const SCORED_CHARS_MIN = 600; // a section shorter than this is weighed by words as if it were this long
export const MEMBER_DEPTH_MAX = 8; // levels of nested workspace members read
export const UNREAD_DIRS = /^(node_modules|bin|obj|\.git|dist|\.claude)$/; // folders the file walk outside git passes over
