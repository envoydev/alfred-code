// guard-read-whole-file-constants.mts - the gated extensions, size thresholds and the navigation line shared by the parts of guard-read-whole-file-command.mts.
// Values only: nothing here reads the environment, a file or the clock.


// Matched in any case: `BIG.TS` read whole is gated too.
export const GATED_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|go|razor|cshtml|xaml|html)$/i;
// The SWEEP branch adds `md`. A loop over every SKILL.md in an install is the single most measured
// dump shape in the collection - 84.1KB from 35 files in one call, 120KB from 46 in another, and
// the only thing that stopped either was the harness's own persisted-output cap. Markdown is not
// symbol-navigable, so the single-file size check deliberately still ignores it: one named
// `.md` file is a fine read, thirty-five of them in a loop is not.
export const SWEEP_EXT_ANY = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|go|razor|cshtml|xaml|html|md)\b/i;
// Small files are cheap to read whole. 200, not 100: measured across four real
// sessions (315 blocks), ~71% of blocks hit 100-200-line files where the forced
// navigation-server detour costs about what the whole-file read would - the guard only pays above 200.
// 400, not 200 (deep hooks review 2026-10-16, the user's ruling): 485 of 590 sized blocks (82%) in two weeks hit 200-400-line
// files, and after a block the model read about 80% of the file anyway, one request later. The range cap and every shell
// span rule bind only above this line count too.
export const THRESHOLD = 400;
// The Read-tool half's size cap for a file with no line count to judge (below); the shell route's slice rule reads it too.
export const BIG_BYTES = 60 * 1024;
// A range this short always passes the range cap, whatever share of the file it is (session audit B9): 40 lines cost
// about what the navigation detour would. A range of 41 lines or more is judged as before.
export const SMALL_RANGE_LINES = 40;
// The hint must be EXECUTABLE, not just correct. The navigation tools can be deferred behind tool search in this
// harness, so naming them is not having them: measured, two sessions carried the rule text saying exactly that and still
// made 100 Bash calls and 0 navigation calls. The stack ships no server (2026-10-24), so the denial points at the one
// place that names this session's loader - the navigation line of the session-start tool order.
export const LOAD_NAV = `  the navigation line of your session-start tool order - its ToolSearch select: loads them\n`
  + `  (a seat whose tools grant them calls them directly; the LSP tool needs no server but the language server\n`
  + `  its language's code intelligence plugin starts)\n`;
