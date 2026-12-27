// guard-read-whole-file-shell.mts - the shell half of guard-read-whole-file-command.mts: a whole-file dump through cat, sed and the rest is the Read block routed around.
// A part of that command: it reads and moves the run's cell (where the shell stands) and does no work at load.
import pathMod from 'node:path';
import { blockCall, isVar, wordOf, wordsIn } from './guard-read-whole-file-base.mts';
import { BIG_BYTES, CD_ALONE, CD_RE, DUMP_VERBS, GATED_EXT, LOAD_NAV, PIPED_TO_SHELL, STAGE_TO_FILE, STDOUT_TARGET, SUBST_SWEEP, SWEEP_CAT_RE, SWEEP_EXT_ANY, TERMINAL_OUT, THRESHOLD, XARGS_CAT_RE } from './guard-read-whole-file-constants.mts';
import { announceWrites, blankQuoted, capSpansOf, countedFrom, gcFilesOf, sweepLoopOf } from './guard-read-whole-file-entry.mts';
import { JudgeBudget, stripHeredocsOf } from './guard-read-whole-file-heredoc.mts';
import { navHint } from './guard-read-whole-file-hint.mts';
import { assignsOf, baseAt, expandWith, globFiles, namedFindOverCap, resolvedPath, resolveLineCount, sizeOf, smallFiles, smallNamedFind, soleNamedFind, walkNamed } from './guard-read-whole-file-size.mts';
import { pipedIntoCheck, segmentSpan, spanFiles } from './guard-read-whole-file-spans.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import type { CapSpan, PipeSpan, ShellView, SpanFile, ToolInput } from './guard-read-whole-file-types.mts';
import { commandMatch, lineHolding, quoteFilled, redirectedGroups, unquotedMatch, wholeFiles } from './guard-read-whole-file-verbs.mts';

// One unquoted brace list of a word, as the shell writes it out: `src/{a,b}.ts` is two files.
const braced = (w: string): string[] => {
  const m = /^([^{}"']*)\{([^{}"',]*,[^{}"']*)\}([^{}"']*)$/.exec(w);
  return m ? (m[2] as string).split(',').map((x) => `${m[1]}${x}${m[3]}`) : [w];
};
const startFolder = (): string => guardReadWholeFileState.payload.cwd || guardReadWholeFileState.anchorDirs[0] || process.cwd();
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

// Every folder a literal `cd` of the command names is one more anchor for a relative target; one that cannot be followed is
// noted. Each newline run is one newline for this scan: CD_RE's `\s*` after a newline separator ran every later newline of
// the run from each one (review M3 of 2.1.6). Only the targets are read, never a position.
function followMoves(command: string, assigns: Map<string, string>): void {
  for (const c of command.replace(/\n\s*/g, '\n').matchAll(CD_RE)) {
    const target = expandWith(assigns, (c[1] as string).replace(/^["']|["']$/g, ''));
    if (target === '-' || isVar(target)) { guardReadWholeFileState.unfollowedCd = true; continue; }
    const abs = pathMod.resolve(startFolder(), guardReadWholeFileState.nativePath(target));
    if (c.index === 0) guardReadWholeFileState.here = abs; // a command that opens with a `cd`: its loop, find or xargs runs there
    if (!guardReadWholeFileState.anchorDirs.includes(abs)) guardReadWholeFileState.anchorDirs.push(abs);
  }
}

// Three shapes dumped whole source trees straight past the single-file check (measured in
// 5 sessions, 16-23 .cs files each, ~20k tokens a sweep): a shell loop whose cat argument is the
// loop VARIABLE, a find -exec whose argument is the literal {}, and a multi-file `cat a.cs b.cs`
// where only the first argument was ever size-checked. The first two are judged here.
// A loop SPANS `;` boundaries by nature, so this one test reads the whole command and not one segment - but the
// extension is tested against the CONSTRUCT's own text, not the whole line, which is what denied
// a command for an unrelated glob in a sibling segment. And a `find -name '<literal filename>'`
// is exempt: no glob metacharacter means it names ONE file - the 'I know the name, not the path'
// idiom, which is sized like any other named target.
// The loop's own text ENDS at `done`: `[^\n]*?` ran straight past it, so an unrelated `cat` in a
// later statement was read as the loop's body. Measured twice at ~88k tokens a block - the
// capabilities skill's own grep-only loop followed by `; cat .mcp.json` was denied as a sweep.
// The LOOP (I4, 2.1.4 audit) is read on a copy of the command whose quoted spans are blanked at the same
// length (shell-writes.mts's reader), so an index into the copy is an index into the command: a `cat` inside a
// quoted string is text the loop carries (an `echo "{...cat .env...}"` payload was denied as a sweep, twice in
// one audit), and a `done` inside one ends nothing. It is a sweep only when a `cat` in its body reads the
// loop VARIABLE and a gated extension names what that variable walks - in the `in` list or in the operand
// itself. Every other loop that happens to mention a `.js` (`node x.js`, a `*.jsonl` ledger) passes.
function judgeSweep(command: string): void {
  const loop = sweepLoopOf(command);
  const sweepM = loop ? null : command.match(/\bfind\b[^\n]*?-exec(?:dir)?\s+cat\b[^\n]*/i)?.[0]
    ?? lineHolding(command, XARGS_CAT_RE);
  if (!loop && !sweepM) return;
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
  if (!loop && !counted && smallNamedFind(command)) return;
  if (!loop && (namedOne || counted || !SWEEP_EXT_ANY.test(sweepText))) return;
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

// The names one segment prints whole: cat's operands, PowerShell's reader's, a sed or an echo that prints a file, and the
// files of every other print verb (wholeFiles). PowerShell's counted reads go into `gcSpans`.
// `less` and `more` have no terminal here and print the file, so they are cat.
function filesOf(view: ShellView, seg: string, hseg: string, gcSpans: SpanFile[]): string[] {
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
  gcFilesOf(gcM, files, gcSpans);
  for (const file of wholeFiles(seg, view.filled, hseg)) files.push(file);
  return files;
}

// A substitution that lists files hands every one to the dump verb (`cat $(find src -name '*.ts')`) - unless it is a find
// that names one file: that file is sized, as `-exec cat` sizes it. A find the guard cannot size whole stays the sweep.
function judgeSubstitution(view: ShellView, at: number, seg: string, hseg: string): void {
  const subSweep = unquotedMatch(seg, hseg, SUBST_SWEEP);
  if (!subSweep) return;
  const sole = soleNamedFind(seg, subSweep[0], baseAt(view.raw, at + subSweep.index, startFolder()));
  const named = sole ? walkNamed(sole.roots, sole.name, sole.folded, true) : 'unsure';
  if (named && named !== 'unsure') blockNamedFind('a listing substitution', named);
  if (named !== 'unsure' || !SWEEP_EXT_ANY.test(subSweep[0])) return;
  global.BLOCK_DETAIL = { branch: 'sweep', shape: 'substitution' };
  blockCall(guardReadWholeFileState.payload, 'route',
    `Blocked: a listing substitution (${subSweep[0].slice(0, 120)}) hands every file it names to the dump verb - a whole-file sweep.\n` +
    `Name the one file and read a range, or grep -n across them for what you need first:\n` + LOAD_NAV,
    `name the one file and read a range, or grep -n across them for what you need first`,
  );
}

// One file a segment prints, or one span of it. A literal span (`sed -n a,bp`, head, tail, `awk NR`) that reaches the
// terminal as it is joins the Read tool's range cap - judged after the file's other checks, so a span they block never
// counts as read (audit 2026-10-10 C11).
function judgeFile(f: string, { printed, range }: SpanFile, pipeSpan: PipeSpan, capSpans: CapSpan[]): void {
  const shown = (lc: number) => pipeSpan.printed(printed(lc));
  // A file of exactly this name is that file: a route folder names `[id].tsx` and `$slug.tsx`, no glob and no variable.
  const literal = guardReadWholeFileState.VIRTUAL.has(f) || resolvedPath(f) !== null;
  const isGlob = !literal && /[*?[]/.test(f);
  const unread = !literal && isVar(f);
  if (range && !unread && !isGlob && GATED_EXT.test(f) && shown(1e9) === printed(1e9)) capSpans.push({ f, range });
  if (shown(1e9) <= THRESHOLD) return; // a span that never prints past the threshold is the targeted read
  // A target still carrying an unexpanded variable is unknowable - the sibling guard's rule:
  // judge nothing rather than deny on a guess. This failed CLOSED before, and half the denials
  // in one measured project were `$R/...` paths the session had every right to read.
  if (unread) return;
  // A glob is a sweep - markdown included, the most measured sweep (`cat skills/*/SKILL.md`) - unless it expands to
  // files that together print no more than one cat the size gate lets through (audit 2026-10-20 C28, 5e550096 /
  // 5e550089: `cat Req/ReorderCategories*.cs` over two 2-line files, and a glob matching one generated migration or
  // none, were denied and the next call read the same files by name). A glob it cannot expand stays a sweep.
  if (isGlob && (GATED_EXT.test(f) || SWEEP_EXT_ANY.test(f))) {
    const matched = guardReadWholeFileState.unfollowedCd ? null : globFiles(guardReadWholeFileState.nativePath(f));
    if (matched && smallFiles(matched)) return;
    blockCall(guardReadWholeFileState.payload, 'route',
      `Blocked: a glob (${f}) hands every matching file to cat - a whole-file sweep, whatever each one weighs.\n` +
      `Name the one file and read a range, or locate the symbol first:\n` + navHint(f),
      `name the one file and read a range, or grep -n '<pattern>' '${f}' first`,
    );
  }
  if (!GATED_EXT.test(f)) {
    // Any other extension is judged by SIZE, as the Read half is: a 130KB `cat big.md` printed whole passed the shell
    // route (audit 2026-10-08, route gap S2). Only a whole print that reaches the terminal - no program reading it.
    if (isGlob || pipeSpan.consumer || shown(1e9) !== 1e9) return;
    const size = sizeOf(f);
    if (size <= BIG_BYTES) return;
    global.BLOCK_DETAIL = { branch: 'size', bytes: size };
    blockCall(guardReadWholeFileState.payload, 'route',
      `Blocked: whole-file print of ${f} (${Math.round(size / 1024)}KB) via ${guardReadWholeFileState.payload.tool_name}.\n` +
      `A file this large does not fit a tool result - printing it whole spends its entire size on context, the\n` +
      `whole-file Read the Read gate blocks routed through the shell. Take what you came for instead:\n` +
      `  grep -n '<pattern>' '${f}'   ->  then a bounded sed -n '<start>,<end>p' on the lines it names\n` +
      `  head -c 2000 '${f}'          ->  the first bytes, when it has no lines\n`,
      `grep -n '<pattern>' '${f}', then a bounded sed -n '<start>,<end>p' on the lines it names`,
    );
    return;
  }
  // Nothing at any anchor prints nothing - a wrong path, a file the command creates first, a target past a cd the guard
  // cannot follow (that one failed CLOSED until complexity stage 1 A5).
  const { lc } = resolveLineCount(f);
  // A whole print past THRESHOLD lines, or a span printing past THRESHOLD lines and more than half the file - the
  // Read half's own 'half the file or less per range'.
  const n = shown(lc);
  if (lc <= THRESHOLD || n <= THRESHOLD || (n !== lc && n <= lc / 2)) return;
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

// One segment of the command, from `at` to `end`. EVERY test is PER SEGMENT, and the extension is tested against the PATH
// the verb names - never against the whole command: that denied a command for an unrelated `*.js` glob sitting in a SIBLING
// segment (replayed: exit 2; the same command minus that segment exit 0).
function judgeSegment(view: ShellView, at: number, end: number): void {
  const seg = view.command.slice(at, end);
  const fseg = view.filled.slice(at, end);
  const hseg = PIPED_TO_SHELL.test(fseg) ? seg : fseg;
  // A pipe into a filter bounds the segment - unless every filter passes its input on (`grep ""`, `awk 1`) or lets
  // more than THRESHOLD lines through (`head -n 9999`): then the segment is judged with what they let through.
  const pipeSpan = segmentSpan(seg, fseg);
  if (!pipeSpan || pipeSpan.printed(1e9) <= THRESHOLD) return;
  // Output redirected INTO a file never reaches the context - `cat a.ts > copy.ts` is a copy,
  // not a dump (an fd form like `2>&1` / `>&2` still prints, so only a path target is exempt) - glued to the name
  // (`cat a.ts>copy.ts`), spelled `1>` or `&>`, or PowerShell's last stage (`| Set-Content copy.cs`) too.
  // A terminal device is the terminal, as it is for a group.
  const target = STDOUT_TARGET.exec(hseg);
  if ((target && !TERMINAL_OUT.test(target[1] as string)) || STAGE_TO_FILE.test(fseg) || pipedIntoCheck(seg, fseg)) return;
  // ...and so is every command inside a group or subshell redirected into a file (U25): the cuts split it at its own `;`
  // (the segment's own text from its first word: one cut after `&&` starts with the space before the group's `{`)
  const own = at + seg.length - seg.trimStart().length;
  if (view.intoFile.some(([a, b]) => own >= a && at + seg.length <= b + 1)) return;

  const gcSpans: SpanFile[] = [];
  const files = filesOf(view, seg, hseg, gcSpans);
  judgeSubstitution(view, at, seg, hseg);
  const entries = files.map((f): SpanFile => ({ f, printed: (lc) => lc })).concat(spanFiles(seg, fseg), gcSpans);
  const capSpans: CapSpan[] = [];
  for (const entry of entries) judgeFile(expandWith(view.assigns, entry.f), entry, pipeSpan, capSpans);
  capSpansOf(capSpans);
}

// The segments of the command in order, each judged where the shell stands when it runs.
function judgeSegments(view: ShellView): void {
  const { command, filled } = view;
  const cuts = [0];
  for (const s of guardReadWholeFileState.groupsAsCuts(filled).matchAll(/&&|\|\||;|\n/g)) cuts.push(s.index, s.index + s[0].length); // a subshell or group's parens are cuts
  cuts.push(command.length);
  guardReadWholeFileState.here = guardReadWholeFileState.payload.cwd || null;
  const stood: Array<string | null> = []; // where the shell stood at each open `(`: a subshell's `cd` ends with it
  const pushed: Array<string | null> = []; // and at each `pushd`, for the `popd` that returns there
  for (let c = 0; c < cuts.length; c += 2) {
    const at = (cuts[c] as number);
    const end = (cuts[c + 1] as number);
    const seg = command.slice(at, end);
    if (filled[at - 1] === '(') stood.push(guardReadWholeFileState.here);
    else if (filled[at - 1] === ')' && stood.length) guardReadWholeFileState.here = stood.pop() ?? null;
    if (/^\s*(?:popd|pop-location)\s*$/i.test(seg)) { guardReadWholeFileState.here = pushed.pop() ?? null; continue; }
    const cd = CD_ALONE.exec(seg);
    if (!cd) { judgeSegment(view, at, end); continue; }
    if (/^\s*push/i.test(seg)) pushed.push(guardReadWholeFileState.here);
    const to = expandWith(view.assigns, wordOf(cd[1]));
    const dir = guardReadWholeFileState.nativePath(to);
    guardReadWholeFileState.here = to === '-' || isVar(to) || (!guardReadWholeFileState.here && !pathMod.isAbsolute(dir)) ? null : pathMod.resolve(guardReadWholeFileState.here || '/', dir);
  }
}

function judgeCommand(raw: string): void {
  // A heredoc body is DATA, not shell: a plan or checklist that merely DESCRIBES a dangerous
  // command is inert text, and matching it blocks a document write for its own prose (reproduced).
  // Blank the payload spans, keeping the character count so any index into the command still holds.
  // A comment is blanked the same way: `grep -n x a.ts # not cat a.ts` runs no cat.
  const uncommented = stripHeredocsOf(raw);
  const command = guardReadWholeFileState.shellWrites ? guardReadWholeFileState.shellWrites.blankComments(uncommented) : uncommented;
  const assigns = assignsOf(command);
  followMoves(command, assigns);
  // ... on the RAW command too, before its heredoc bodies are blanked.
  if (!DUMP_VERBS.test(command) && !DUMP_VERBS.test(raw)) return;
  judgeSweep(command);
  // The segments, stages, verbs, pipes and redirects are read on `filled` (quoteFilled): a quoted `;`, `|`, `>` or
  // verb is text. A segment piped into a shell runs its strings, so it is read as written.
  const filled = quoteFilled(command);
  judgeSegments({ raw, command, filled, assigns, intoFile: redirectedGroups(filled) });
}

/**
 * Judges one shell call: it returns where the command may run and blocks through blockCall where it may not. A command past
 * the judging budget is blocked, never let through.
 * @param input - the call's tool input: the command.
 */
export function judgeShell(input: ToolInput): void {
  // First and on EVERY shell call, not just the dump verbs: a grep, a build and a test run all name the files whose
  // conventions the session needs. The write targets are the ones shell-writes.mts reads, an interpreter script's own among them.
  announceWrites();
  try {
    judgeCommand(String(input.command || ''));
  } catch (err) {
    if (!(err instanceof JudgeBudget)) throw err;
    global.BLOCK_DETAIL = { branch: 'budget', matched: err.message };
    blockCall(guardReadWholeFileState.payload, 'route', `Blocked: this command is too large or too deeply nested for the read guard to judge inside its\n` +
      `budget (${guardReadWholeFileState.JUDGE_WORK.max} characters of judging) - nothing ran, and a command it cannot judge is read as the whole-file dump it may be.\n` +
      `Split it into smaller commands, or locate what you need first and read that range. Where the navigation tools\n` +
      `are deferred, load them first with\n` + LOAD_NAV,
      'split the command into smaller commands, or locate what you need first and read that range');
  }
}
