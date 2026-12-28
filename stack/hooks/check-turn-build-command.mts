// check-turn-build-command.mts - Stop only. ONE scoped build check per turn,
// seeded OFF: nothing runs unless ALFRED_CODE_TURN_CHECK=1, and it turns on per project only after a
// measured week shows 'green' claims with no check behind them.
//   Stop  reads the turn's changed files from git - every path `git status` lists whose mtime is past the
//         previous Stop's marker (<data root>/state/sessions/turn-check-<session>), or past the session's start on its
//         first Stop - and when they hold source files, runs ONE check per nearest root - `tsc --noEmit -p
//         <tsconfig>` (the project's own node_modules/.bin/tsc) for TypeScript, `dotnet build --no-restore
//         -v q <csproj>` for C# - and hands the first 20 error lines back as a Stop block. Once per turn: the
//         continuation Stop after ITS OWN block (the Stop chain) passes and leaves the marker alone, so its
//         fix-up edits are the next turn's check.
// It was a PostToolUse hook on every edit too, listing the written paths - a process the model waited on after
// each edit, in every project, while no project had the check on (hooks review 2026-10-16). Git already knows
// what changed; the marker's time says which changes are this turn's. Outside a git work tree, or with no
// marker and no readable session start, nothing is this turn's and the check passes.
// A missing compiler, a timeout or anything unreadable is a pass: this hook reports errors, it never
// guesses them. It carries its OWN declared timeout (60s, HOOK_TIMEOUTS in
// scripts/install/settings-hook-table.mts) - the one documented exception to the 10s rule - and keeps its checks
// inside BUDGET_MS of it. The checks are check-turn-build-checks.mts; this file holds the Stop step.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedSince, groupRoots, runChecks, sessionStartMs } from './check-turn-build-checks.mts';
import { WHOLE_ANSWER } from './guard-stop-contract-pending-constants.mts';
import type { Outcome, Root, StopPayload, StopResult } from './check-turn-build-types.mts';
const ENTRY_FILE = fileURLToPath(new URL('./check-turn-build.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// hook-prelude.mts and layout.mts load inside a try, so an install without them runs the check unchanged; a prelude
// older than this hook may lack every member but the four it calls outright, so the other four are feature-detected.
type PreludeModule = typeof import('./hook-prelude.mts');
type Prelude = Pick<PreludeModule, 'envOf' | 'markStopHeld' | 'standDown' | 'cursorStandDown' | 'stopHoldOut'>
  & Partial<Pick<PreludeModule, 'stopHeldThisCycle' | 'switchOn' | 'yieldToCopiedTwin' | 'sweepStale'>>;
type Layout = Pick<typeof import('./layout.mts'), 'statePath' | 'findState' | 'statsPath' | 'dataRootOf' | 'variablesName'>;
interface Gates
{
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined;
  switchOn: (suffix: string) => boolean;
  stopHeld: (input: StopPayload) => boolean;
  markHeld: (input: StopPayload) => void;
}
// Where this session's marker is written, and where it is read: the data root, or the pre-2.8.0 home.
interface Places
{
  root: string;
  docs: string;
  sid: string;
  layout: Layout | null;
  marker: string;
  lastMarker: string;
}

// A root left unchecked - never restored, or reading a project that was never built - is one `mode: probe` row a kind.
const UNJUDGED = [
  ['not-restored', 'a project the turn changed was never restored, so dotnet build --no-restore could not judge it'],
  ['not-built', 'a project the turn changed references one that was never built, so tsc --noEmit could not judge it'],
] as const;
const PASS: StopResult = Object.freeze({ code: 0, stderr: '' });

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every hook; null where one
// of them stands the hook down. A skewed copy (a newer hook beside an older or a missing prelude) runs the check with what it has: the bare ALFRED_CODE_
// read, and a stand-down on any continuation.
function gates(): Gates | null
{
  const out: Gates = {
    envOf: (env, suffix) => env[`ALFRED_CODE_${suffix}`],
    switchOn: (suffix) => String(out.envOf(process.env, suffix) || '').trim() === '1',
    stopHeld: (input) => !!(input && input.stop_hook_active),
    markHeld: () => {},
  };
  try
  {
    const prelude = require('./hook-prelude.mts') as Prelude;
    out.envOf = prelude.envOf;
    const heldThisCycle = prelude.stopHeldThisCycle;
    if (heldThisCycle)
    {
      out.stopHeld = (input) => heldThisCycle('check-turn-build', input);
      out.markHeld = (input) => prelude.markStopHeld('check-turn-build', input);
    }
    // the hook profile applies here: strict reads the seeded 0 as on
    const profileSwitch = prelude.switchOn;
    if (typeof profileSwitch === 'function') out.switchOn = (suffix) => profileSwitch(suffix);
    if (prelude.standDown('check-turn-build')) return null;
    // The plugin's copy also steps aside for a copied history-session: on the copy route that copy carries the check
    // (its row folds into history-session's), so the plugin's would run it a second time.
    if (typeof prelude.yieldToCopiedTwin === 'function' && prelude.yieldToCopiedTwin('history-session')) return null;
  }
  catch { /* an install without the prelude runs the hook unchanged */ }
  return out;
}

// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards.
function cursorOff(payload: StopPayload): boolean
{
  try { return (require('./hook-prelude.mts') as Prelude).cursorStandDown(payload, ENTRY_FILE); } catch { return false; /* no prelude: run */ }
}

// 2.8.0: session scratch, <data root>/state/sessions/ (layout.mts); the marker a pre-2.8.0 hook left in <docs>/flow/ is
// still read once, and without layout.mts beside this file flow/ stays the only home.
function placesOf(payload: StopPayload, envOf: Gates['envOf']): Places
{
  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd());
  const docs = path.resolve(root, envOf(process.env, 'DOCS_PATH') || '.alfred/docs');
  const sid = String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_');
  const name = `turn-check-${sid.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  let layout: Layout | null = null;
  try { layout = require('./layout.mts') as Layout; } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
  const legacy = path.join(docs, 'flow', name);
  return { root, docs, sid, layout, marker: layout ? layout.statePath(root, 'sessions', name) : legacy, lastMarker: layout ? layout.findState(root, 'sessions', name) : legacy };
}

// This turn began at the previous Stop's marker, or - the session's first Stop - when the session began. The marker
// moves to now before the check, so an edit made after this Stop is the next turn's. 0: no start is known.
function moveMarker({ marker, lastMarker }: Places, transcript: string): number
{
  let since = 0;
  try { since = fs.statSync(lastMarker).mtimeMs; } catch { since = sessionStartMs(transcript); }
  try
  {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, `${new Date().toISOString()}\n`);
    const prelude = require('./hook-prelude.mts') as Prelude;
    if (typeof prelude.sweepStale === 'function') prelude.sweepStale(path.dirname(marker), 'turn-check-');
  }
  catch { /* no marker: the next Stop measures from the session start again */ }
  return since;
}

// One row of the session's hook-blocks ledger, after the four fields every row carries.
function ledgerRow({ root, docs, sid, layout }: Places, row: Record<string, unknown>): void
{
  try
  {
    const dir = layout ? layout.statsPath(root, ['hook-blocks']) : path.join(docs, 'hook-blocks');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: 'Stop', tool: '', ...row })}\n`);
  }
  catch { /* a log row never throws */ }
}

// The hint's switch, spelled for the file the project's values are in: variables.json's PascalCase key, or the env key of the
// old dotenv file an unconverted project still holds. A layout.mts without the name reader (an older copy route) reads as variables.json.
function switchOff(root: string, layout: Layout | null): string
{
  let name = 'variables.json';
  try { if (layout && typeof layout.variablesName === 'function' && typeof layout.dataRootOf === 'function') name = layout.variablesName(path.join(root, ...layout.dataRootOf(root).split('/'))); }
  catch { /* the file name is only wording: variables.json */ }
  return name === 'variables.json' ? '"TurnCheck": "0" in the data root\'s variables.json' : `ALFRED_CODE_TURN_CHECK=0 in the data root's ${name}`;
}

// What the block hands back: the failed commands, the first error lines, and the switch.
function failureText(places: Places, roots: Root[], outcomes: Outcome[], errors: string[]): string
{
  const { root, layout } = places;
  const ran = outcomes.filter((o) => o.outcome === 'errors').map((o) => o.root);
  const commands = roots.filter((checked) => ran.includes(checked.config)).map((checked) => (checked.kind === 'ts'
    ? `tsc --noEmit -p ${path.basename(checked.config)} (in ${path.relative(root, checked.cwd) || '.'})`
    : `dotnet build --no-restore -v q ${path.relative(root, checked.config)}`));
  return `This turn changed source files and the build check for them fails - ${commands.join('; ')}.\n` +
    `The first ${errors.length} error line(s):\n${errors.join('\n')}\n` +
    'Fix them, or say plainly why they stand, before ending the turn. The check runs once per turn;\n' +
    `${switchOff(root, layout)} switches it off.\n${WHOLE_ANSWER}\n`;
}

// THE STOP STEP - run by history-session.js inside its own Stop process (the user's ruling of 2026-10-16: this hook
// started a node process every turn to read a switch that is off in every project), or by this file's own wiring where
// history-session is not wired. Its gates are its own, so history switched off leaves the check alone and the reverse.
// Returns { code, stderr }: 2 blocks the stop with the text; 0 passes. Never throws, never exits.
export function stopCheck(rawPayload: unknown): StopResult
{
  const gate = gates();
  if (!gate || !gate.switchOn('TURN_CHECK')) return PASS;
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) return PASS;
  const payload = rawPayload as StopPayload;
  if (cursorOff(payload) || payload.hook_event_name !== 'Stop') return PASS;
  // The continuation after OUR block passes and leaves the marker where the blocked Stop set it, so the fix-up edits
  // are the next turn's check - once per turn. One a sibling Stop hook caused is checked: its fix-up edits are this
  // turn's (hook-prelude.mts, the Stop chain - audit 2026-10-08 S1).
  if (gate.stopHeld(payload)) return PASS;

  const places = placesOf(payload, gate.envOf);
  const since = moveMarker(places, String(payload.transcript_path || ''));
  if (!since) return PASS;
  const roots = groupRoots(changedSince(places.root, since), places.root);
  if (!roots.length) return PASS;
  const { errors, outcomes } = runChecks(roots);
  // The week's tally can tell a checked turn from one the check could not judge; the block rate skips a mode row.
  for (const [kind, why] of UNJUDGED)
  {
    const unjudged = outcomes.filter((o) => o.outcome === kind);
    if (!unjudged.length) continue;
    ledgerRow(places, { mode: 'probe', kind, reason: `probe: ${why} - logged, not blocked`, detail: { roots: unjudged.map((o) => path.relative(places.root, o.root)) } });
  }
  if (!errors.length) return PASS;

  ledgerRow(places, { reason: `the turn's build check failed: ${errors.length} error line(s) shown`, detail: { roots: outcomes } });
  gate.markHeld(payload);
  return {
    code: 2, // guard-ask: Stop hold
    stderr: failureText(places, roots, outcomes, errors),
  };
}

// Its own wiring - the copy route with history-session not picked, or an install the fold has not reached yet.
if (IS_MAIN)
{
  let payload: unknown = null;
  try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const r = stopCheck(payload);
  if (r.code === 2) try { process.stdout.write((require('./hook-prelude.mts') as Prelude).stopHoldOut(r.stderr)); } catch { /* no prelude: the hold alone */ }
  if (r.stderr) process.stderr.write(r.stderr);
  process.exit(r.code);
}
