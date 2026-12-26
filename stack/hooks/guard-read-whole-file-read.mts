// guard-read-whole-file-read.mts - the Read half of guard-read-whole-file-command.mts: a file read whole is blocked by its lines, or by its bytes where it holds no symbols, and a range counts against the file's cap.
// A part of that command: it reads the run's cell and keeps no state of its own.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import pathMod from 'node:path';
import { blockCall, docsRootEnv } from './guard-read-whole-file-base.mts';
import { BIG_BYTES, CAP, GATED_EXT, HARNESS_TASK_OUTPUT, HARNESS_TOOL_RESULTS_DIR, PDF_HEAD_BYTES, PDF_WHOLE_PAGES, RENDERED_IMAGE, SNIFF_BYTES, THRESHOLD, UNLINED_CHARS } from './guard-read-whole-file-constants.mts';
import { treeState } from './guard-read-whole-file-git.mts';
import { navHint } from './guard-read-whole-file-hint.mts';
import { docsRootRel, rangeCap } from './guard-read-whole-file-rules.mts';
import { lineCountOf, realPathOf } from './guard-read-whole-file-size.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import type { ToolInput } from './guard-read-whole-file-types.mts';
const require = createRequire(import.meta.url);

const anchored = (p: string): string => pathMod.resolve(guardReadWholeFileState.anchorDirs[0] || process.cwd(), p);

// A harness tool-result or task-output file is the harness's own spill, not project code: the guard has nothing to steer
// there. Judged on the real path, so a dot-dot or a link out of the harness folder is judged where it lands.
function isHarnessFile(file: string): boolean {
  if (!file) return false;
  const real = realPathOf(anchored(file));
  if (HARNESS_TASK_OUTPUT.test(real.replace(/\\/g, '/'))) return true;
  const configDir = process.env.CLAUDE_CONFIG_DIR || pathMod.join(os.homedir() || '', '.claude');
  const parts = pathMod.relative(realPathOf(anchored(pathMod.join(configDir, 'projects'))), real).split(pathMod.sep);
  return parts.length >= 4 && parts[0] !== '..' && parts[2] === HARNESS_TOOL_RESULTS_DIR && !pathMod.isAbsolute(parts[0] as string);
}

// A Markdown file its reader is told to read whole: a plan under the docs root's work/plans/ (plans/ before 2.8.0, until an
// update moves it) is a seat's MANDATED input - a verifier denied its 65KB plan read it back through two ranges at once, so
// the block bought a round trip and nothing else (audit 2026-10-10, session 5e550060) - and a scoring draft
// (mode-output-scoring) is the grader's.
function isMandatedRead(file: string): boolean {
  if (!/\.md$/i.test(file)) return false;
  const docsRel = docsRootRel(docsRootEnv().replace(/\\/g, '/'));
  const dataRel = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).dataRoot(process.env); } catch { return '.alfred'; } })();
  const slashed = file.replace(/\\/g, '/');
  return [`${dataRel}/state/sessions/scoring/`, `${docsRel}/work/plans/`, `${docsRel}/plans/`].some((folder) => slashed.includes(folder)); // plans/ is pre-2.8.0
}

// The first bytes of a file, or null where it cannot be read.
function headOf(file: string, maxBytes: number): Buffer | null {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      return buf.subarray(0, fs.readSync(fd, buf, 0, maxBytes, 0));
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

// The page count is the document's own page objects; 0 where it hides them (compressed object streams) or cannot be read.
const pdfPages = (file: string, size: number): number =>
  (headOf(file, Math.min(size, PDF_HEAD_BYTES))?.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) || []).length;

// A file too big to fit a tool result is the most predictable whole-read in the system, whatever its extension: the harness
// spills the oversized output to disk, and the recovery Read pulls the whole thing straight back into context. Measured: a
// 93KB spill read WHOLE, twice, for 99,277 chars and no hook-block row, because the extension was not on the gated list.
// This branch judges SIZE, not language, and it only ever objects to the whole-file SHAPE - a ranged read of the same file
// passes untouched, which is the entire remedy.
function judgeBySize(file: string, input: ToolInput): void {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { /* missing - let Read surface its own error */ }
  // A PDF Read naming its `pages` is a range, and a rendered image costs visual tokens by its pixels, never its bytes -
  // at most 4,784 for the largest the model takes (platform.claude.com/docs/en/build-with-claude/vision, 'Resolution and
  // token cost'), where 60KB of text is about 15,000. Both were blocked, and the issue-diagnoser's screenshot Read with
  // them (audit 2026-10-08).
  const whole = (input.offset ?? 0) <= 1 && input.limit == null && input.pages == null && !RENDERED_IMAGE.test(file);
  if (size <= BIG_BYTES || !whole || isMandatedRead(file)) return;
  if (/\.pdf$/i.test(file)) {
    // The binary remedy below ('head -c', 'file') answered nothing for a PDF (hooks review 2026-10-16): a longer one is read
    // through `pages`, at most 20 a call, and so is one whose count is unknown.
    const pages = pdfPages(file, size);
    if (pages > 0 && pages <= PDF_WHOLE_PAGES) return;
    blockCall(guardReadWholeFileState.payload, 'route', `Blocked: whole-file Read of ${file} (${Math.round(size / 1024)}KB, ${pages ? `${pages} pages` : 'page count unknown'}).\n`
      + 'Read a PDF by page: Read with `pages: "1-5"` (at most 20 pages a call), then the next range only if the first did not answer.\n',
      `Read ${file} with pages: "1-5" (at most 20 pages a call)`);
  }
  // A grep remedy needs LINES. This branch judges size, not language, so it also catches the 93KB PNG and the one-line
  // minified bundle, where `grep -n` and an offset+limit Read both answer nothing (measured: 2 wasted calls on an image).
  const head = headOf(file, SNIFF_BYTES);
  const unlined = !!head && (head.includes(0) || head.toString('latin1').split('\n').some((line) => line.length > UNLINED_CHARS));
  blockCall(guardReadWholeFileState.payload, 'route',
    `Blocked: whole-file Read of ${file} (${Math.round(size / 1024)}KB).\n` +
    `A file this large does not fit a tool result - reading it whole spends its entire size on\n` +
    `context, and every message after it re-sends that. Take what you came for instead:\n` +
    (unlined
      ? `This file is binary or minified - it has no lines to grep or to Read by range. Page it:\n`
        + `  head -c 2000 '${file}'      ->  the first bytes, capped\n`
        + `  sed -n '1,40p' '${file}'    ->  a page, if it has lines at all\n`
        + `  file '${file}'              ->  what it is, when the bytes say nothing`
      : `  grep -n '<pattern>' '${file}'   ->  then Read with offset+limit on the lines it names\n`
        + `A persisted/spilled output is the common case here: grep or tail it, never Read it whole.`),
    `grep -n '<pattern>' '${file}', then Read with offset and limit on the lines it names`,
  );
}

/**
 * Judges one Read call: it returns where the call may run and blocks through blockCall where it may not.
 * @param input - the call's tool input: the file and the range it asks for.
 */
export function judgeRead(input: ToolInput): void {
  const file = input.file_path || '';
  if (isHarnessFile(file)) return;
  // Only the source and markup files navigated by symbol or read by range are judged by lines: the symbol-navigable
  // languages the stack's LSP plugins cover (TS/JS family, C#, Go), plus large templates (Angular .html, Razor
  // .razor/.cshtml, WPF .xaml). SQL/SCSS/markdown aren't symbol-nav.
  if (!GATED_EXT.test(file)) { judgeBySize(file, input); return; }
  const lineCount = lineCountOf(file);
  if (lineCount <= THRESHOLD) return; // none for a missing or unreadable file: Read surfaces its own error

  const offset = Math.max(1, input.offset ?? 1);
  // A head window genuinely smaller than the file is targeted; a limit that spans
  // the whole file (limit: 2000 from the top) is a whole-file Read wearing a range.
  if ((input.offset ?? 0) <= 1 && (input.limit == null || input.limit >= lineCount)) {
    blockCall(guardReadWholeFileState.payload, 'route',
      `Blocked: whole-file Read of ${file} (${lineCount} lines). Read is for code you've ALREADY located: locate the\n` +
        `symbol, then Read its range with offset+limit. A limit covering the whole file is still a whole read, and ranges\n` +
        `of one file may cover at most ${Math.round(CAP * 100)}% of it per session - never read it in halves.\n` +
        (treeState(anchored(file)) === 'changed' ? `Reviewing this change? Its diff is the review route: git diff HEAD -- '${file}'\n` : '') +
        navHint(file),
      `locate the symbol, then Read its range with offset and limit`,
    );
  }

  // Cumulative cap: one rule with the shell's literal spans (rangeCap, in guard-read-whole-file-rules.mts). A range that
  // starts past the last line reads nothing, so it is no row: its negative count let every later range of the file pass.
  const end = Math.min(lineCount, offset + (input.limit != null ? input.limit : lineCount) - 1);
  if (offset <= lineCount) rangeCap(anchored(file), file, lineCount, offset, end);
}
