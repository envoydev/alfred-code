// PreToolUse gate (matchers: Read + Bash): enforce alfred-navigation.md's hard rule - "Read
// is for code you've ALREADY located, never to find a symbol." Blocks a whole-file Read of a
// large source file so navigation goes through the navigation tools (LSP documentSymbol -> goToDefinition, or the server the tool order names)
// first; on Bash it blocks the same dump routed around the Read tool (a bare `cat file.ts` -
// measured: one session cat-ed the exact file the Read matcher had blocked, unblocked, and a
// 47-file grep loop dumped ~19.8k tokens the guard never saw). It also caps CUMULATIVE ranged
// reads per file per session: 2-3 half-splits that reconstruct the whole file satisfied the
// per-call check in 7 files across one run with zero counter-examples, so past ~60% coverage
// the remainder goes through the navigation tools. A cat whose output is redirected into a file is a copy,
// not a dump, and passes. A block goes through blockCall: the prelude's ask or deny on stdout with exit 0 (a Cursor deny or
// park exits 2), or, with no prelude, the reason on stderr and exit 2. Exit 0 with no output allows the call.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import pathMod from 'node:path';
import { ENTRY_FILE, blockCall, docsRootEnv, isVar, wordOf, wordsIn } from './guard-read-whole-file-base.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import { CAP, escapeRe, rangeCap } from './guard-read-whole-file-rules.mts';
import type { SpanFile } from './guard-read-whole-file-types.mts';
import { JudgeBudget, navHint, stripHeredocsOf, treeState } from './guard-read-whole-file-heredoc.mts';
import { assignsOf, baseAt, expandWith, globFiles, lineCountOf, namedFindOverCap, resolvedPath, resolveLineCount, sizeOf, smallFiles, soleNamedFind, walkNamed } from './guard-read-whole-file-size.mts';
import { STAGE_TO_FILE, TERMINAL_OUT, commandMatch, lineHolding, quoteFilled, redirectedGroups, unquotedMatch, wholeFiles } from './guard-read-whole-file-verbs.mts';
import { BIG_BYTES, GATED_EXT, LOAD_NAV, SWEEP_EXT_ANY, THRESHOLD } from './guard-read-whole-file-constants.mts';
import { segmentSpan, spanFiles } from './guard-read-whole-file-spans.mts';
import { announceWrites, blankQuoted, capSpansOf, countedFrom, gcFilesOf, sweepLoopOf } from './guard-read-whole-file-entry.mts';

const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

declare global
{
  // The judging budget and its test-preload ceiling (JUDGE_WORK below). BLOCK_VERDICT and BLOCK_DETAIL: hook-prelude.mts.
  var JUDGE_WORK: { used: number, max: number } | undefined;
  var JUDGE_WORK_MAX: unknown;
}
// The judging budget (review M3 of 2.1.6), its thresholds in this one place. It counts WORK, never time, so a
// command gets the same verdict on any machine under any load: each judging step charges the characters it reads,
// past JUDGE_MAX_WORK the command is blocked - judged the conservative way, never let through. The credential guard
// carries the same budget. The count is `global.JUDGE_WORK`; a test preload lowers the ceiling through
// `global.JUDGE_WORK_MAX`.
// 20x the most any of 54,503 recorded commands cost (99,197), and about a second of judging
const JUDGE_MAX_WORK = 2000000;
guardReadWholeFileState.JUDGE_WORK = global.JUDGE_WORK = { used: 0, max: Number(global.JUDGE_WORK_MAX) || JUDGE_MAX_WORK };

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
guardReadWholeFileState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    guardReadWholeFileState.envOf = prelude.envOf;
    off = prelude.standDown('guard-read-whole-file');
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}
guardReadWholeFileState.payload = undefined!;
try {
  guardReadWholeFileState.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // unparseable stdin - don't block
}
if (!guardReadWholeFileState.payload || typeof guardReadWholeFileState.payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorStandDown(guardReadWholeFileState.payload, ENTRY_FILE); } catch { /* no prelude: run */ }
if (cursorOff) process.exit(0);

// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: unknown, ...rest: unknown[]) => boolean;
  process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
  const exit: typeof process.exit = process.exit.bind(process);
  process.exit = ((code?: number | string | null) => {
    if (code === 2 || global.BLOCK_VERDICT) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || guardReadWholeFileState.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(guardReadWholeFileState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: guardReadWholeFileState.payload.hook_event_name || guardReadWholeFileState.payload.tool_name || '',
          tool: guardReadWholeFileState.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: guardReadWholeFileState.payload.agent_id || null,
          tool_use_id: guardReadWholeFileState.payload.tool_use_id || null,
          reason: ((global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0] as string).slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  }) as typeof process.exit;
})();
// The image formats the Read tool renders for the model (the vision page's supported formats), costed in visual tokens by
// their pixel dimensions, not by their bytes.
const RENDERED_IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
// Same extensions as GATED_EXT, unanchored - a sweep command names its files inside a glob or a loop body,
// never as the string's own tail, so the anchored GATED_EXT (guard-read-whole-file-constants.mts) can never match a command line.
const GATED_EXT_ANY = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|go|razor|cshtml|xaml|html)\b/i;
// The harness's own output files, read back by the model and never project code: tool results under
// <config dir>/projects/<project>/<session>/tool-results/, and a session's background task output under
// <tmp>/claude-<uid>/<project>/<session>/tasks/<id>.output.
const HARNESS_TOOL_RESULTS_DIR = 'tool-results';
const HARNESS_TASK_OUTPUT = /\/claude-\d+\/[^/]+\/[^/]+\/tasks\/[^/]+\.output$/;
// Resolve a possibly-relative path the way the session sees it. The hook subprocess's own
// cwd is NOT the Bash tool's persisted cwd (a prior `cd` in another call moves it), so a bare
// relative path must be anchored - same anchor the sibling hooks use (measured: 10 relative
// `cat -n` dumps after a `cd` all resolved ENOENT -> lineCount 0 -> the guard silently passed
// ~20k tokens of whole-file dumps; reproduced: the same payload blocks from the project root).
guardReadWholeFileState.anchorDirs = [process.env.CLAUDE_PROJECT_DIR, guardReadWholeFileState.payload.cwd, process.cwd()].filter((d): d is string => typeof d === 'string' && d !== '');
// A `cd <dir> &&` at the head of the command moves the anchor for everything after it, and a
// relative target then resolves nowhere - which failed CLOSED and denied the call. Add every
// literal `cd` target as one more candidate anchor; a variable or `-` target is unfollowable and
// simply contributes nothing. The sibling cross-project guard tracks the same thing positionally.
const CD_VERB = 'set-location|push-location|chdir|pushd|cd|sl';
const CD_RE = new RegExp(`(?:^|&&|\\|\\||;|\\n|\\(|\\|)\\s*(?:${CD_VERB})\\s+(?:-(?:literal)?path\\s+)?("[^"]+"|'[^']+'|[^\\s;|&()]+)`, 'gi');
// A segment that is one `cd` and nothing else, which moves the shell for the segments after it.
const CD_ALONE = new RegExp(`^\\s*(?:${CD_VERB})\\s+(?:-(?:literal)?path\\s+)?((?:"[^"]+"|'[^']+'|\\\\\\s|[^\\s"'\\\\])+)\\s*$`, 'i');
// `xargs` and its flags up to the `cat` it runs: a flag's value may be glued to it (`-n1`, `-I{}`) or the next word.
const XARGS_CAT = String.raw`xargs\s+(?:-(?:[ILnPdEs]\s+(?:"[^"]*"|'[^']*'|[^\s"'-]\S*)|\S+)\s+)*cat\b`;
const XARGS_CAT_RE = new RegExp(String.raw`\|\s*${XARGS_CAT}`, 'i');
const SWEEP_CAT_RE = new RegExp(String.raw`-exec(?:dir)?\s+cat\b|\b${XARGS_CAT}`, 'i');
// One unquoted brace list of a word, as the shell writes it out: `src/{a,b}.ts` is two files.
const braced = (w: string): string[] => {
  const m = /^([^{}"']*)\{([^{}"',]*,[^{}"']*)\}([^{}"']*)$/.exec(w);
  return m ? (m[2] as string).split(',').map((x) => `${m[1]}${x}${m[3]}`) : [w];
};
// Git Bash / MSYS spell a Windows path in POSIX MOUNT form (`/c/Users/...`, `/cygdrive/c/...`),
// which node on win32 resolves against the CURRENT drive instead - the same falsehood that made
// the cross-project guard block a session's own temp cleanup. Translate before resolving; off
// Windows the spelling is a real POSIX path and is never touched.
// The translation is shell-writes.mts's one home (2.1.5 M8); without the module a path is taken as written.
guardReadWholeFileState.nativePath = (p) => String(p);
try { ({ nativePath: guardReadWholeFileState.nativePath } = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* an install without it */ }
// A git object a command prints whole (`git show HEAD:src/a.ts`, `:src/a.ts`), read once and sized as the file it is
// (audit 2026-10-30 HK-19): its spelling is the key the size and line checks below look up before the disk.
guardReadWholeFileState.VIRTUAL = new Map();
// The folder the shell stands in where a name is judged: the call's own until a `cd` of the command moves it, null where
// the guard cannot follow one.
guardReadWholeFileState.here = guardReadWholeFileState.payload.cwd || null;
// Set by the shell matcher when the command cd's somewhere it cannot follow (a variable, `-`): a relative target that
// resolves nowhere may then sit under that unknown directory.
guardReadWholeFileState.unfollowedCd = false;

const input = guardReadWholeFileState.payload.tool_input || {};

// A heredoc body is DATA, not shell: a plan or checklist that merely DESCRIBES a dangerous command
// is inert text, and matching it blocks a document write for its own prose (reproduced). Blank the
// payload spans, keeping the character count so any index into the command still holds - with
// shell-writes.mts's blanker, which keeps each heredoc's FIRST line: `cat <<'EOF'; cat big.ts` runs its
// dump on that line, and blanking the whole match hid it (2.1.6 K1).
guardReadWholeFileState.blankHeredocs = (c) => c; // a copy that runs before shell-writes.mts lands blanks nothing and judges every body as code
guardReadWholeFileState.heredocsOf = () => [];
guardReadWholeFileState.heredocBody = () => '';
guardReadWholeFileState.heredocVerbatim = () => false;
guardReadWholeFileState.heredocSubstitutions = () => [];
guardReadWholeFileState.commandIndex = () => 0;
guardReadWholeFileState.groupsAsCuts = (t) => t;
try { ({ blankHeredocs: guardReadWholeFileState.blankHeredocs, heredocsOf: guardReadWholeFileState.heredocsOf, heredocBody: guardReadWholeFileState.heredocBody, heredocVerbatim: guardReadWholeFileState.heredocVerbatim, heredocSubstitutions: guardReadWholeFileState.heredocSubstitutions, commandIndex: guardReadWholeFileState.commandIndex, groupsAsCuts: guardReadWholeFileState.groupsAsCuts } = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* an install without it */ }
guardReadWholeFileState.actorKey = String(guardReadWholeFileState.payload.agent_id || 'main');
// Stage 4c: where a rule store exists the loader's view decides - a store rule (a root's in a joined child too) is named
// by its path, a native one by .claude/rules. Read only once a write matched a rule (`ruleAt`, in
// guard-read-whole-file-rules.mts); without the loader its `ruleInstalled` decides.
guardReadWholeFileState.loaded = undefined;
guardReadWholeFileState.UNGOVERNED_MD = new RegExp(
  `(?:^|[\\s"'=])(?:\\./)?(?:\\.claude|${escapeRe(docsRootEnv().replace(/^\.\//, '').replace(/\/+$/, ''))})/`);
// ---- the verbs that print a whole file under another name (2.1.6) -------------------------------------------------------
// Found while fixing review item 5 of 2.1.6: nl, tac, sort, base64, dd if=, a copy onto /dev/stdout, curl file://, vim's
// print, an identity sed / awk / perl -p script, grep with an empty pattern and the rest each printed a source file whole
// past the cat check. wholeFiles (guard-read-whole-file-verbs.mts) names the files a pipeline segment prints whole, for the size gate cat already meets;
// a bounded run (cut of one field, bat -r, a real pattern, output into a file) names none. `grep .` stays an allowed
// filter.
// `while read l; do echo "$l"; done < file`: a read loop whose body echoes every line unconditionally is cat. One pass
// over the command's loop words, its answer kept for the command's every `done` stage.
guardReadWholeFileState.loopMemo = { command: null, echoes: false };
// A `cat` / `nl` / `tac` handed a substitution that lists files (`cat $(find src -name '*.ts')`, `` cat `git ls-files` ``)
// prints every one it lists: the glob sweep spelled as a command.
const SUBST_SWEEP = /\b(?:cat|nl|tac|bat)\s+(?:-\w+\s+)*["']?(?:\$\(|`)\s*(?:find|fd|ls|git\s+ls-files|rg\s+--files)\b[^)`]*[)`]/;
// The one block of a find that names a file too big to print whole, for the `-exec cat` form and the substitution form.
function blockNamedFind(sweep: string, found: { file: string, why: string }): void {
  global.BLOCK_DETAIL = { branch: 'named-find-dump', file: pathMod.basename(found.file) };
  blockCall(guardReadWholeFileState.payload, 'route',
    `Blocked: ${sweep} prints ${found.file} whole - ${found.why}.\n` +
    `The find names the file, but the cat after it prints every line, which is the whole-file read the Read gate\n` +
    `blocks. Locate what you need first (the navigation tools - LSP documentSymbol / goToDefinition - or grep -n for a\n` +
    `pattern), then read only the ranges that matter. Where the navigation tools are deferred, load them first with\n` + LOAD_NAV,
    `locate what you need first with grep -n '<pattern>', then read only that range`,
  );
}
// ---- Shell matcher: a whole-file dump via cat/sed is the Read block routed around ----
// SHELL ROUTE: which tools carry a shell command (Bash, PowerShell, Monitor) is shell-writes.mts's one list,
// shipped beside this hook on both routes. A copy that runs before it lands judges by the payload's shape - a
// string `command` - and blanks no quoted span in the loop test below.
guardReadWholeFileState.shellWrites = null;
try { guardReadWholeFileState.shellWrites = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts'); } catch { guardReadWholeFileState.shellWrites = null; }
if (guardReadWholeFileState.shellWrites ? guardReadWholeFileState.shellWrites.isShellTool(guardReadWholeFileState.payload.tool_name) : typeof input.command === 'string') {
  // Runs FIRST and on EVERY Bash call, not just the dump verbs: a grep, a build and a test run all
  // name the files whose conventions the session needs, and none of them reaches the checks below.
  // ... plus the write targets shell-writes.mts reads, an interpreter script's own writes among them (`p = '<file>'` then
  // `open(p, 'w')` in a `python3 - <<'EOF'` splice - audit 2026-10-10, session 5e550066: 14 such edits drew no notice).
  announceWrites();
  try {
  // A heredoc body is DATA, not shell: a plan or checklist that merely DESCRIBES a dangerous
  // command is inert text, and matching it blocks a document write for its own prose (reproduced).
  // Blank the payload spans, keeping the character count so any index into the command still holds.
  // A comment is blanked the same way: `grep -n x a.ts # not cat a.ts` runs no cat.
  const uncommented = stripHeredocsOf(String(input.command || ''));
  const command = guardReadWholeFileState.shellWrites ? guardReadWholeFileState.shellWrites.blankComments(uncommented) : uncommented;
  // Anchors and same-command assignments, computed once for every check below.
  const assigns = assignsOf(command);
  // Each newline run is one newline for this scan: CD_RE's `\s*` after a newline separator ran every later newline of
  // the run from each one (review M3 of 2.1.6). Only the targets are read, never a position.
  for (const c of command.replace(/\n\s*/g, '\n').matchAll(CD_RE)) {
    const target = expandWith(assigns, (c[1] as string).replace(/^["']|["']$/g, ''));
    if (target === '-' || isVar(target)) { guardReadWholeFileState.unfollowedCd = true; continue; }
    const abs = pathMod.resolve(guardReadWholeFileState.payload.cwd || guardReadWholeFileState.anchorDirs[0] || process.cwd(), guardReadWholeFileState.nativePath(target));
    if (c.index === 0) guardReadWholeFileState.here = abs; // a command that opens with a `cd`: its loop, find or xargs runs there
    if (!guardReadWholeFileState.anchorDirs.includes(abs)) guardReadWholeFileState.anchorDirs.push(abs);
  }
  // Only `cat`/`sed` were gated, so the same whole-file dump walked through under any other verb:
  // `head -n 100000`, `tail -n +1`, `less`, `awk '1'`, `python3 -c "print(open(f).read())"` all
  // passed (reproduced x5 against a 1371-line file).
  // This pre-filter must name every verb the branches below look for: a verb missing here is a branch that never runs.
  // Get-Content / gc / type are the PowerShell route's cat - wired on that tool, and unjudged until now.
  // ... and on the RAW command too, before its heredoc bodies are blanked.
  // ... and the verbs that print a whole file under another name (wholeFiles), perl's handle reads and php's (2.1.6).
  const DUMP_VERBS = /\bcat\b|\bsed\b|\bhead\b|\btail\b|\bless\b|\bmore\b|\bawk\b|\bopen\(|\breadFileSync\b|\breadTextFile(?:Sync)?\b|File\.read|\bget-content\b|\bgc\b|\btype\b|\b(?:nl|tac|rev|fmt|expand|unexpand|fold|pr|od|xxd|hexdump|base64|strings|paste|column|sort|uniq|bat|batcat|cut|iconv|zcat|gzcat|zmore|zless|dd|cp|curl|vim?|nvim|gvim|ex|view|look|tee|done|split|diff|comm|sqlite3|[ef]?grep|rg|perl|ruby|php|open|readline|read_file|slurp|file_get_contents|readfile)\b|\b(?:shuf|vis|join|bzcat|xzcat|zstdcat|lz4cat|gzip|gunzip|bzip2|bunzip2|xz|unxz|lzma|unlzma|zstd|unzstd|lz4|brotli)\b|\bgit\b(?=[^\n;&|]*\b(?:show|diff)\b)/i;
  if (!DUMP_VERBS.test(command) && !DUMP_VERBS.test(String(input.command || ''))) process.exit(0);
  // EVERY test below is PER SEGMENT, and the extension is tested against the PATH the verb names -
  // never against the whole command. Testing `GATED_EXT_ANY` against the whole compound command
  // denied a command for an unrelated `*.js` glob sitting in a SIBLING segment (replayed: exit 2;
  // the same command minus that segment exit 0), and the sweep test running above the loop denied
  // an exact-filename `find -name` because a co-located bounded `grep | head -20` shared the line.
  // A path this guard cannot resolve is judged by its own segment, which is the old behaviour
  // narrowed to one segment rather than the whole line.
  const gatedIn = (text: string) => GATED_EXT_ANY.test(text);

  // Three shapes dumped whole source trees straight past the single-file check below (measured in
  // 5 sessions, 16-23 .cs files each, ~20k tokens a sweep): a shell loop whose cat argument is the
  // loop VARIABLE, a find -exec whose argument is the literal {}, and a multi-file `cat a.cs b.cs`
  // where only the first argument was ever size-checked. None can be size-checked per file.
  // A loop SPANS `;` boundaries by nature, so this one test stays above the segment loop - but the
  // extension is tested against the CONSTRUCT's own text, not the whole line, which is what denied
  // a command for an unrelated glob in a sibling segment. And a `find -name '<literal filename>'`
  // is exempt: no glob metacharacter means it names ONE file - the 'I know the name, not the path'
  // idiom, which falls through to the size check below like any other named target (its own denial
  // text used to advise doing exactly that).
  // The loop's own text ENDS at `done`: `[^\n]*?` ran straight past it, so an unrelated `cat` in a
  // later statement was read as the loop's body. Measured twice at ~88k tokens a block - the
  // capabilities skill's own grep-only loop followed by `; cat .mcp.json` was denied as a sweep.
  // The LOOP (I4, 2.1.4 audit) is read on a copy of the command whose quoted spans are blanked at the same
  // length (shell-writes.mts's reader), so an index into the copy is an index into the command: a `cat` inside a
  // quoted string is text the loop carries (an `echo "{...cat .env...}"` payload was denied as a sweep, twice in
  // one audit), and a `done` inside one ends nothing. It is a sweep only when a `cat` in its body reads the
  // loop VARIABLE and a gated extension names what that variable walks - in the `in` list or in the operand
  // itself. Every other loop that happens to mention a `.js` (`node x.js`, a `*.jsonl` ledger) passes.
  const loop = sweepLoopOf(command);
  const sweepM = loop ? null : command.match(/\bfind\b[^\n]*?-exec(?:dir)?\s+cat\b[^\n]*/i)?.[0]
    ?? lineHolding(command, XARGS_CAT_RE);
  if (loop || sweepM) {
    const sweepText = sweepM ?? '';
    const sweep = loop ? 'a shell loop over a file list'
      : /-exec/i.test(sweepText) ? 'find -exec cat' : 'xargs cat';
    // `-iname` names one file the same way, case folded (audit 2026-10-20 H7: 8 corpus rows of `-iname <literal> | xargs cat`
    // were denied as sweeps)
    const namedFind = loop ? null : sweepText.match(/-(i?)name\s+(?=(["']?))((?:"[^"*?[\]]+"|'[^'*?[\]]+'|[^"'\s*?[\]]+))(?=\s|$)/);
    const oneName = wordOf(namedFind?.[3]);
    // The literal-name exemption rests on 'no glob metacharacter means it names ONE file'. That
    // holds for a source file and fails completely for `-name SKILL.md`, which names one file per
    // skill directory - 35 of them in the measured dump, 46 in the next. So the exemption does not
    // cover markdown: a repeated literal `.md` name across a tree is the sweep, not the idiom.
    const namedOne = namedFind && !/\.md\b/i.test(oneName);
    const sweepMasked = loop ? '' : blankQuoted(sweepText);
    const catAt = loop ? -1 : sweepMasked.search(SWEEP_CAT_RE);
    const counted = catAt >= 0 && countedFrom(sweepMasked, catAt + sweepMasked.slice(catAt).search(/\bcat\b/) + 3);
    // ... and the files it names are SIZED, as a `cat` of each would be (H7: `find src -name big.ts -exec cat {} \;` printed
    // a 900-line file whole). Found under the find's start points, a bounded walk; one over THRESHOLD lines or BIG_BYTES is
    // the dump the Read half blocks.
    const bigNamed = namedOne && !counted ? namedFindOverCap(sweepText, oneName, namedFind[1] === 'i') : null;
    if (bigNamed) blockNamedFind(sweep, bigNamed);
    if (loop || (!namedOne && !counted && SWEEP_EXT_ANY.test(sweepText))) {
      global.BLOCK_DETAIL = loop ? { branch: 'sweep', var: loop.var, operand: loop.operand } : { branch: 'sweep', shape: sweep };
      blockCall(guardReadWholeFileState.payload, 'route',
        `Blocked: whole-file sweep of source files via ${sweep}.\n` +
        `Every file in the sweep is dumped unchecked - the per-file size gate cannot see a loop\n` +
        `variable or a find placeholder. Per alfred-navigation.md, locate what you need first\n` +
        `(the navigation tools - LSP documentSymbol / goToDefinition - or grep -n for a pattern), then read only the\n` +
        `ranges that matter. If you genuinely need one whole small file, cat it by name. Where the navigation\n` +
        `tools are deferred, load them first with\n` + LOAD_NAV,
        `locate what you need first with grep -n '<pattern>', then read only that range`,
      );
    }
  }
  // The segments, stages, verbs, pipes and redirects below are read on `filled` (quoteFilled): a quoted `;`, `|`, `>` or
  // verb is text. A segment piped into a shell runs its strings, so it is read as written.
  const filled = quoteFilled(command);
  const intoFile = redirectedGroups(filled);
  const cuts = [0];
  for (const s of guardReadWholeFileState.groupsAsCuts(filled).matchAll(/&&|\|\||;|\n/g)) cuts.push(s.index, s.index + s[0].length); // a subshell or group's parens are cuts
  cuts.push(command.length);
  guardReadWholeFileState.here = guardReadWholeFileState.payload.cwd || null;
  const stood: Array<string | null> = []; // where the shell stood at each open `(`: a subshell's `cd` ends with it
  const pushed: Array<string | null> = []; // and at each `pushd`, for the `popd` that returns there
  for (let c = 0; c < cuts.length; c += 2) {
    const at = (cuts[c] as number);
    const seg = command.slice(at, cuts[c + 1]);
    const fseg = filled.slice(at, cuts[c + 1]);
    if (filled[at - 1] === '(') stood.push(guardReadWholeFileState.here);
    else if (filled[at - 1] === ')' && stood.length) guardReadWholeFileState.here = stood.pop() ?? null;
    if (/^\s*(?:popd|pop-location)\s*$/i.test(seg)) { guardReadWholeFileState.here = pushed.pop() ?? null; continue; }
    const cd = CD_ALONE.exec(seg);
    if (cd) {
      if (/^\s*push/i.test(seg)) pushed.push(guardReadWholeFileState.here);
      const to = expandWith(assigns, wordOf(cd[1]));
      const dir = guardReadWholeFileState.nativePath(to);
      guardReadWholeFileState.here = to === '-' || isVar(to) || (!guardReadWholeFileState.here && !pathMod.isAbsolute(dir)) ? null : pathMod.resolve(guardReadWholeFileState.here || '/', dir);
      continue;
    }
    const hseg = /\|[ \t]*(?:(?:sudo|env|exec|command)[ \t]+)*(?:\S*\/)?(?:bash|sh|zsh|dash|ksh|fish|pwsh|powershell)\b/i.test(fseg) ? seg : fseg;
    // A pipe into a filter bounds the segment - unless every filter passes its input on (`grep ""`, `awk 1`) or lets
    // more than THRESHOLD lines through (`head -n 9999`): then the segment is judged with what they let through.
    const pipeSpan = segmentSpan(seg, fseg);
    if (!pipeSpan || pipeSpan.printed(1e9) <= THRESHOLD) continue;
    // Output redirected INTO a file never reaches the context - `cat a.ts > copy.ts` is a copy,
    // not a dump (an fd form like `2>&1` / `>&2` still prints, so only a path target is exempt) - glued to the name
    // (`cat a.ts>copy.ts`), spelled `1>` or `&>`, or PowerShell's last stage (`| Set-Content copy.cs`) too.
    // A terminal device is the terminal, as it is for a group.
    const target = /(?:^|[^\d&<>])(?:1|&)?>>?\|?\s*([^&\s>|][^\s;|&<>()]*)/.exec(hseg);
    if ((target && !TERMINAL_OUT.test(target[1] as string)) || STAGE_TO_FILE.test(fseg)) continue;
    // ...and so is every command inside a group or subshell redirected into a file (U25): the cuts split it at its own `;`
    // (the segment's own text from its first word: one cut after `&&` starts with the space before the group's `{`)
    const own = at + seg.length - seg.trimStart().length;
    if (intoFile.some(([a, b]) => own >= a && at + seg.length <= b + 1)) continue;

    // Per pipeline segment: a bare `cat <gated file>` (or sed -n '1,$p') with no limiting
    // filter after it is a whole-file dump; `cat f | head -40` / grep / wc are targeted. `less` and `more` have no
    // terminal here and print the file, so they are cat; a `head -n <huge>`, a `tail -n +1` and an `awk 1` are sized
    // with the spans and wholeFiles below - each was refused whatever the file's size until the sizes decided.
    // PowerShell's reader: bounded by -TotalCount / -Head / -First / -Tail / -Last; its path is the
    // positional argument or -Path / -LiteralPath, and the values of its other parameters are not paths.
    // The verb must be the segment's COMMAND (its start, or after a pipe, a paren, a brace or the quote of a script a shell runs, `pwsh -Command "..."`) - `grep type a.ts`
    // and `git gc` name the word as an argument. On the PowerShell tool `cat` is its alias.
    const powershell = guardReadWholeFileState.payload.tool_name === 'PowerShell';
    const gcM = unquotedMatch(seg, hseg, powershell ? /(?:^\s*|[|(&{"']\s*)(?:get-content|gc|type|cat)\s+((?:(?:-\w+|"[^"]+"|'[^']+'|[^\s;&|<>]+)\s*)+)/i
      : /(?:^\s*|[|(&{"']\s*)(?:get-content|gc|type)\s+((?:(?:-\w+|"[^"]+"|'[^']+'|[^\s;&|<>]+)\s*)+)/i);
    const catAll = powershell && gcM ? null : commandMatch(seg, hseg, /(?<![=-])\b(?:cat|less|more)\s+((?:(?:-\w+|"[^"]+"|'[^']+'|[^\s;&|<>]+)\s*)+)/);
    const files = catAll ? wordsIn(catAll[1] as string).filter((t) => !t.startsWith('-')).flatMap(braced).map(wordOf) : [];
    const sedM = unquotedMatch(seg, hseg, /\bsed\s+-n\s+["']1,\$p["']\s+("[^"]+"|'[^']+'|[^\s;&|<>]+)/);
    if (sedM) files.push((sedM[1] as string).replace(/^["']|["']$/g, ''));
    // `echo "$(cat f)"` prints what its substitution read; an assignment or a runtime's `-e "$(cat f)"` does not.
    const subM = unquotedMatch(seg, hseg, /\b(?:echo|printf)\b[^;&|\n]{0,200}?(?:\$\(|`)\s*(?:cat|nl|tac)\s+(?:-\w+\s+)*("[^"]+"|'[^']+'|[^\s;&|<>)`]+)/);
    if (subM) files.push((subM[1] as string).replace(/^["']|["']$/g, ''));
    const gcSpans: SpanFile[] = [];
    gcFilesOf(gcM, files, gcSpans);
    files.push(...wholeFiles(seg, filled, hseg));
    // A substitution that lists files hands every one to the dump verb (`cat $(find src -name '*.ts')`).
    const subSweep = unquotedMatch(seg, hseg, SUBST_SWEEP);
    // ... unless it is a find that names one file: that file is sized, as `-exec cat` sizes it. A find the guard cannot
    // size whole stays the sweep.
    const stands = subSweep ? baseAt(String(input.command || ''), at + subSweep.index, guardReadWholeFileState.payload.cwd || guardReadWholeFileState.anchorDirs[0] || process.cwd()) : null;
    const sole = subSweep ? soleNamedFind(seg, subSweep[0], stands) : null;
    const named = sole ? walkNamed(sole.roots, sole.name, sole.folded, true) : 'unsure';
    if (named && named !== 'unsure') blockNamedFind('a listing substitution', named);
    if (subSweep && named === 'unsure' && SWEEP_EXT_ANY.test(subSweep[0])) {
      global.BLOCK_DETAIL = { branch: 'sweep', shape: 'substitution' };
      blockCall(guardReadWholeFileState.payload, 'route',
        `Blocked: a listing substitution (${subSweep[0].slice(0, 120)}) hands every file it names to the dump verb - a whole-file sweep.\n` +
        `Name the one file and read a range, or grep -n across them for what you need first:\n` + LOAD_NAV,
        `name the one file and read a range, or grep -n across them for what you need first`,
      );
    }
    const entries = files.map((f) => ({ f, printed: (lc) => lc } as SpanFile)).concat(spanFiles(seg, fseg), gcSpans);
    // A literal span (`sed -n a,bp`, head, tail, `awk NR`) that reaches the terminal as it is joins the Read tool's range
    // cap - judged after the file's other checks, so a span they block never counts as read (audit 2026-10-10 C11).
    const capSpans = [];
    for (const { f: rawF, printed, range } of entries) {
    const f = expandWith(assigns, rawF);
    const shown = (lc: number) => pipeSpan.printed(printed(lc));
    // A file of exactly this name is that file: a route folder names `[id].tsx` and `$slug.tsx`, no glob and no variable.
    const literal = guardReadWholeFileState.VIRTUAL.has(f) || resolvedPath(f) !== null;
    const isGlob = !literal && /[*?[]/.test(f);
    const unread = !literal && isVar(f);
    if (range && !unread && !isGlob && GATED_EXT.test(f) && shown(1e9) === printed(1e9)) capSpans.push({ f, range });
    if (shown(1e9) <= THRESHOLD) continue; // a span that never prints past the threshold is the targeted read
    // A target still carrying an unexpanded variable is unknowable - the sibling guard's rule:
    // judge nothing rather than deny on a guess. This failed CLOSED before, and half the denials
    // in one measured project were `$R/...` paths the session had every right to read.
    if (unread) continue;
    // A glob is a sweep - markdown included, the most measured sweep (`cat skills/*/SKILL.md`) - unless it expands to
    // files that together print no more than one cat the size gate lets through (audit 2026-10-20 C28, 5e550096 /
    // 5e550089: `cat Req/ReorderCategories*.cs` over two 2-line files, and a glob matching one generated migration or
    // none, were denied and the next call read the same files by name). A glob it cannot expand stays a sweep.
    if (isGlob && (GATED_EXT.test(f) || SWEEP_EXT_ANY.test(f))) {
      const matched = guardReadWholeFileState.unfollowedCd ? null : globFiles(guardReadWholeFileState.nativePath(f));
      if (matched && smallFiles(matched)) continue;
      blockCall(guardReadWholeFileState.payload, 'route',
        `Blocked: a glob (${f}) hands every matching file to cat - a whole-file sweep, whatever each one weighs.\n` +
        `Name the one file and read a range, or locate the symbol first:\n` + navHint(f),
        `name the one file and read a range, or grep -n '<pattern>' '${f}' first`,
      );
    }
    if (!GATED_EXT.test(f)) {
      // Any other extension is judged by SIZE, as the Read half is: a 130KB `cat big.md` printed whole passed the shell
      // route (audit 2026-10-08, route gap S2). Only a whole print that reaches the terminal - no program reading it.
      if (isGlob || pipeSpan.consumer || shown(1e9) !== 1e9) continue;
      const size = sizeOf(f);
      if (size > BIG_BYTES) {
        global.BLOCK_DETAIL = { branch: 'size', bytes: size };
        blockCall(guardReadWholeFileState.payload, 'route',
          `Blocked: whole-file print of ${f} (${Math.round(size / 1024)}KB) via ${guardReadWholeFileState.payload.tool_name}.\n` +
          `A file this large does not fit a tool result - printing it whole spends its entire size on context, the\n` +
          `whole-file Read the Read gate blocks routed through the shell. Take what you came for instead:\n` +
          `  grep -n '<pattern>' '${f}'   ->  then a bounded sed -n '<start>,<end>p' on the lines it names\n` +
          `  head -c 2000 '${f}'          ->  the first bytes, when it has no lines\n`,
          `grep -n '<pattern>' '${f}', then a bounded sed -n '<start>,<end>p' on the lines it names`,
        );
      }
      continue;
    }
    // Nothing at any anchor prints nothing - a wrong path, a file the command creates first, a target past a cd the guard
    // cannot follow (that one failed CLOSED until complexity stage 1 A5).
    const { lc } = resolveLineCount(f);
    // A whole print past THRESHOLD lines, or a span printing past THRESHOLD lines and more than half the file - the
    // Read half's own 'half the file or less per range'.
    const n = shown(lc);
    if (lc > THRESHOLD && n > THRESHOLD && (n === lc || n > lc / 2)) {
      blockCall(guardReadWholeFileState.payload, 'route',
        `Blocked: ${n === lc ? 'whole-file dump' : `a ${n}-line span`} of ${f} (${lc} lines) via ${guardReadWholeFileState.payload.tool_name}.\n` +
        `Per alfred-navigation.md, a bare cat/sed of a large source file is the same\n` +
        `whole-file read the Read gate blocks - routed through the shell.\n` +
        (guardReadWholeFileState.VIRTUAL.has(f)
          ? `It is a git object, so bound the print: git show '${f}' | grep -n '<pattern>', then\n` +
            `git show '${f}' | sed -n '<start>,<end>p' on the lines it names (git diff <rev> -- <path> for what changed).\n`
          : navHint(f)),
        `locate what you need first with grep -n '<pattern>' '${f}', then read that range`,
      );
    }
    }
    capSpansOf(capSpans);
  }
  } catch (err) {
    if (!(err instanceof JudgeBudget)) throw err;
    global.BLOCK_DETAIL = { branch: 'budget', matched: err.message };
    blockCall(guardReadWholeFileState.payload, 'route', `Blocked: this command is too large or too deeply nested for the read guard to judge inside its\n` +
      `budget (${guardReadWholeFileState.JUDGE_WORK.max} characters of judging) - nothing ran, and a command it cannot judge is read as the whole-file dump it may be.\n` +
      `Split it into smaller commands, or locate what you need first and read that range. Where the navigation tools\n` +
      `are deferred, load them first with\n` + LOAD_NAV,
      'split the command into smaller commands, or locate what you need first and read that range');
  }
  process.exit(0);
}

// ---- Read matcher ----
const path = input.file_path || '';
// A harness tool-result or task-output file is the harness's own spill, not project code: the guard has nothing to steer
// there. Judged on the real path, so a dot-dot or a link out of the harness folder is judged where it lands.
const configDir = process.env.CLAUDE_CONFIG_DIR || pathMod.join(os.homedir() || '', '.claude');
const realOrResolved = (p: string): string => { const abs = pathMod.resolve(guardReadWholeFileState.anchorDirs[0] || process.cwd(), p); try { return fs.realpathSync(abs); } catch { return abs; } };
const isHarnessFile = (p: string): boolean => {
  if (!p) return false;
  const real = realOrResolved(p);
  if (HARNESS_TASK_OUTPUT.test(real.replace(/\\/g, '/'))) return true;
  const parts = pathMod.relative(realOrResolved(pathMod.join(configDir, 'projects')), real).split(pathMod.sep);
  return parts.length >= 4 && parts[0] !== '..' && parts[2] === HARNESS_TOOL_RESULTS_DIR && !pathMod.isAbsolute((parts[0] as string));
};
if (isHarnessFile(path)) process.exit(0);
// Only gate source / markup files we navigate by symbol or read by range:
// the symbol-navigable languages the stack's LSP plugins cover (TS/JS family,
// C#, Go), plus large templates (Angular .html, Razor .razor/.cshtml, WPF
// .xaml) where you should read the range. SQL/SCSS/markdown aren't symbol-nav.
// A file too big to fit a tool result is the most predictable whole-read in the system, whatever
// its extension: the harness spills the oversized output to disk, and the recovery Read pulls the
// whole thing straight back into context. Measured: a 93KB spill read WHOLE, twice, for 99,277
// chars and no hook-block row, because the extension was not on the gated list. This branch judges
// SIZE, not language, and it only ever objects to the whole-file SHAPE - a ranged read of the same
// file passes untouched, which is the entire remedy. BIG_BYTES itself is declared beside THRESHOLD.
if (!GATED_EXT.test(path)) {
  let size = 0;
  try { size = fs.statSync(path).size; } catch { /* missing - let Read surface its own error */ }
  // A PDF Read naming its `pages` is a range, and a rendered image costs visual tokens by its pixels, never its bytes -
  // at most 4,784 for the largest the model takes (platform.claude.com/docs/en/build-with-claude/vision, 'Resolution and
  // token cost'), where 60KB of text is about 15,000. Both were blocked, and the issue-diagnoser's screenshot Read with
  // them (audit 2026-10-08).
  const whole = (input.offset ?? 0) <= 1 && input.limit == null && input.pages == null && !RENDERED_IMAGE.test(path);
  // A plan under the docs root's work/plans/ (plans/ before 2.8.0, until an update moves it) is a seat's MANDATED input,
  // read whole by design: a verifier denied its 65KB plan read it back through two ranges at once, so the block bought a
  // round trip and nothing else (audit 2026-10-10, session 5e550060).
  const docsRel = docsRootEnv().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  // A scoring draft (mode-output-scoring) is the grader's mandated input the same way: the seat reads the whole draft.
  const dataRel = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).dataRoot(process.env); } catch { return '.alfred'; } })();
  const scoringDraft = /\.md$/i.test(path) && String(path).replace(/\\/g, '/').includes(`${dataRel}/state/sessions/scoring/`);
  const planFile = scoringDraft || (/\.md$/i.test(path) && [`${docsRel}/work/plans/`, `${docsRel}/plans/`].some((d) => String(path).replace(/\\/g, '/').includes(d))); // plans/ is pre-2.8.0
  if (size > BIG_BYTES && whole && !planFile && /\.pdf$/i.test(path)) {
    // A PDF is read by PAGE: the Read tool takes one of 10 pages or fewer whole, and a longer one only through `pages`,
    // at most 20 a call - the binary remedy below ('head -c', 'file') answered nothing for one (hooks review 2026-10-16).
    // The page count is the document's own page objects; a count it hides (compressed object streams) asks for pages.
    let pages = 0;
    try {
      const fd = fs.openSync(path, 'r');
      const buf = Buffer.alloc(Math.min(size, 8 * 1024 * 1024));
      fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      pages = (buf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) || []).length;
    } catch { pages = 0; }
    if (pages > 0 && pages <= 10) process.exit(0);
    blockCall(guardReadWholeFileState.payload, 'route', `Blocked: whole-file Read of ${path} (${Math.round(size / 1024)}KB, ${pages ? `${pages} pages` : 'page count unknown'}).\n`
      + 'Read a PDF by page: Read with `pages: "1-5"` (at most 20 pages a call), then the next range only if the first did not answer.\n',
      `Read ${path} with pages: "1-5" (at most 20 pages a call)`);
  }
  if (size > BIG_BYTES && whole && !planFile) {
    // A grep remedy needs LINES. This branch judges size, not language, so it also catches the 93KB
    // PNG and the one-line minified bundle, where `grep -n` and an offset+limit Read both answer
    // nothing (measured: 2 wasted calls on an image). Sniff the first bytes and prescribe PAGING there.
    let head = null;
    try {
      const fd = fs.openSync(path, 'r');
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, 4096, 0);
      fs.closeSync(fd);
      head = buf.subarray(0, n);
    } catch { /* unreadable - fall back to the line-based remedy */ }
    const unlined = !!head && (head.includes(0) || head.toString('latin1').split('\n').some((l) => l.length > 1000));
    blockCall(guardReadWholeFileState.payload, 'route',
      `Blocked: whole-file Read of ${path} (${Math.round(size / 1024)}KB).\n` +
      `A file this large does not fit a tool result - reading it whole spends its entire size on\n` +
      `context, and every message after it re-sends that. Take what you came for instead:\n` +
      (unlined
        ? `This file is binary or minified - it has no lines to grep or to Read by range. Page it:\n`
          + `  head -c 2000 '${path}'      ->  the first bytes, capped\n`
          + `  sed -n '1,40p' '${path}'    ->  a page, if it has lines at all\n`
          + `  file '${path}'              ->  what it is, when the bytes say nothing`
        : `  grep -n '<pattern>' '${path}'   ->  then Read with offset+limit on the lines it names\n`
          + `A persisted/spilled output is the common case here: grep or tail it, never Read it whole.`),
      `grep -n '<pattern>' '${path}', then Read with offset and limit on the lines it names`,
    );
  }
  process.exit(0);
}
const lineCount = lineCountOf(path);
if (lineCount === 0) process.exit(0); // missing/unreadable - let Read surface its own error
if (lineCount <= THRESHOLD) process.exit(0);

const offset = Math.max(1, input.offset ?? 1);
const wholeShape = (input.offset ?? 0) <= 1 && (input.limit == null || input.limit >= lineCount);
// A head window genuinely smaller than the file is targeted; a limit that spans
// the whole file (limit: 2000 from the top) is a whole-file Read wearing a range.
if (wholeShape) {
  const state = treeState(pathMod.resolve(guardReadWholeFileState.anchorDirs[0] || process.cwd(), path));
  blockCall(guardReadWholeFileState.payload, 'route',
    `Blocked: whole-file Read of ${path} (${lineCount} lines). Read is for code you've ALREADY located: locate the\n` +
      `symbol, then Read its range with offset+limit. A limit covering the whole file is still a whole read, and ranges\n` +
      `of one file may cover at most ${Math.round(CAP * 100)}% of it per session - never read it in halves.\n` +
      (state === 'changed' ? `Reviewing this change? Its diff is the review route: git diff HEAD -- '${path}'\n` : '') +
      navHint(path),
    `locate the symbol, then Read its range with offset and limit`,
  );
}

// Cumulative cap: one rule with the shell's literal spans (rangeCap, in guard-read-whole-file-rules.mts). A range that
// starts past the last line reads nothing, so it is no row: its negative count let every later range of the file pass.
const end = Math.min(lineCount, offset + (input.limit != null ? input.limit : lineCount) - 1);
if (offset <= lineCount) rangeCap(pathMod.resolve(guardReadWholeFileState.anchorDirs[0] || process.cwd(), path), path, lineCount, offset, end);
process.exit(0);
