// shell-writes-carry.mts - the scripts a command hands to a shell, in both shells' readings (carriedScripts, carriedBoth), and the sensitive runner's lines (sensitiveRuns).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import { shellWritesState } from './shell-writes-state.mts';
import type { CarriedList, Heredoc, Parsed, Run, ScanOpts, SensitiveRuns } from './shell-writes-types.mts';
import { blankComments, blankHeredocs, heredocsOf, joinContinuations } from './shell-writes-quote.mts';
import { parseShell } from './shell-writes-walk.mts';
import { newRun } from './shell-writes-effects.mts';
import { carriedOf } from './shell-writes-carried-of.mts';
import { RUNNER_DEPTH } from './shell-writes-words-constants.mts';

// Every command is read two ways where the shells part (the twelfth gate, the thirteenth review). The first reading is
// zsh's and sh's: echo reads its escapes whatever -e / -E says (sh and dash print `-E` and still read them), a printf
// format ends at `\c`, and a print whose stdout goes to a file or stderr joins no stream. The second is bash's: echo
// reads escapes only after -e (the last of -e / -E decides), a printf format prints `\c` and goes on, and every print
// joins the stream - zsh's multios sends a pipe stage's redirected output down the pipe too, and an enclosing `2>&1`,
// `|&` or `exec` sends stderr there. A pass sets `readingsDiffer` when one of these met a text where the two part, and
// carriedScripts then reads the command again with `bashReading` on.
shellWritesState.bashReading = false;
shellWritesState.readingsDiffer = false;
// sensitiveRuns(raw, opts) - the command lines a command hands the sensitive runner, through every carried script (3 deep):
// [{ text, cwd }]. The shell dispatcher judges each one again with the guards that keep a reader of their own. The array's
// `unread` is true when a text naming the runner was left unwalked - past the depth or the scan budget - so the caller
// judges conservatively (final review 2026-10-30, FB: nothing stops judging silently at a count).
export function sensitiveRuns(raw: unknown, opts: ScanOpts = {}): SensitiveRuns {
  const run = opts.run || newRun(opts);
  const out: SensitiveRuns = [];
  out.unread = false;
  const walk = (text: string, cwd: string | null | undefined, depth: number): void => {
    // a line read from no file names the runner in its own text; one reading script files is walked whole
    if (!opts.files && !/with-sensitive/.test(text)) return;
    if (depth > RUNNER_DEPTH || run.budget.over()) { if (/with-sensitive/.test(text)) out.unread = true; return; }
    for (const sc of carriedScripts(text, { cwd: cwd || undefined, files: opts.files, run })) {
      if (sc.runner) out.push({ text: sc.text, cwd: sc.cwd || cwd || null });
      walk(sc.text, sc.cwd || cwd, depth + 1);
    }
  };
  walk(String(raw || ''), opts.cwd || null, 0);
  return out;
}
// carriedScripts(raw, opts): the scripts a command hands to a shell, parsed the way scanShell parses it. `opts.cwd`
// resolves a script file (without one only an absolute path is read, and only when `files` is true); `opts.run` shares a
// scan run. Scripts it could not read are in `opts.run.unread` (the returned array's `unread` too).
export function carriedScripts(raw: unknown, opts: ScanOpts = {}): CarriedList {
  try { return carriedScriptsIn(raw, opts); }
  catch (e) {
    shellWritesState.bashReading = false;
    shellWritesState.readingsDiffer = false;
    const none: CarriedList = [];
    none.unread = opts.run ? opts.run.unread : [];
    none.unread.push({ at: 0, why: `the reader failed on this command (${(e && (e as { name?: string }).name) || 'error'})`, path: null, force: true });
    return none;
  }
}
function carriedScriptsIn(raw: unknown, opts: ScanOpts = {}): CarriedList {
  const text = String(raw || '');
  const run = opts.run || newRun(opts);
  if (run.budget.over()) { run.unread.push({ at: 0, why: run.budget.why, path: null }); const none: CarriedList = []; none.unread = run.unread; return none; }
  const heredocs = heredocsOf(text);
  const command = joinContinuations(blankComments(blankHeredocs(text, heredocs)));
  const P = parseShell(command);
  const out = carriedBoth(P, text, heredocs, opts, run);
  out.unread = run.unread;
  return out;
}
// carriedBoth: carriedOf, read again with `bashReading` on when the shells part on this command - bash's reading's
// scripts join the first's. The one home for carriedScripts and scanShell (gate 13: scanShell read the first alone, so a
// write only bash's echo carried - a Windows path's backslashes, the text after a `\c` - passed the cross-project guard).
export function carriedBoth(P: Parsed, raw: string, heredocs: Heredoc[], opts: ScanOpts, run: Run): CarriedList {
  const outer = shellWritesState.readingsDiffer;
  shellWritesState.readingsDiffer = false;
  const out: CarriedList = carriedOf(P, raw, heredocs, opts, run);
  if (shellWritesState.readingsDiffer && !shellWritesState.bashReading) {
    shellWritesState.bashReading = true;
    try {
      const seen = new Set<string>(out.map((sc) => `${sc.at}\0${sc.text}`));
      for (const sc of carriedOf(P, raw, heredocs, opts, run)) if (!seen.has(`${sc.at}\0${sc.text}`)) out.push(sc);
    } finally { shellWritesState.bashReading = false; }
  }
  shellWritesState.readingsDiffer = outer || shellWritesState.readingsDiffer;
  return out;
}
