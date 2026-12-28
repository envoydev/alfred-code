// docs-session-command.mts - what docs-session.js runs: makes the project's docs (every domain under the docs root) the starting point of a session
// and keeps them honest at its end.
//   SessionStart  -> folds merged branches' doc versions into mainline, then pushes the map's orientation block, this branch's
//                    overrides and conflicts, and how to read by section; snapshots the tree for the end check
//   SubagentStart -> the same orientation for a dispatched subagent (SessionStart context never reaches one at
//                    dispatch; a seat's own compaction runs SessionStart inside it, with its agent_id), and the
//                    snapshot the finish ask below compares against
//   PreToolUse SubagentHandback -> what THAT agent WROTE, once, before its report leaves: a file it wrote that also
//                    changed and hits watch.json denies the hand-back with the owning sections quoted, so whoever made
//                    the change says whether the docs still hold, and the retried hand-back carries the answer
//   SubagentStop  -> the same ask for a seat that stopped without a hand-back (a harness with no such tool)
//   PreToolUse    -> records reads of the docs and attributes each write to the agent that made it; holds the FIRST
//                    change under a source root until a section was read, handing the covering section over inline -
//                    what a merge just folded into mainline comes first
//   Stop          -> once per session, the same ask for what the SESSION wrote itself (a skill's work is main-session
//                    work) plus every change no actor claimed - a script's output, a tool this hook is not wired on
// `docs-session:<part>` in ALFRED_CODE_HOOKS_OFF turns a part off - block, gate or ask (the env audit of 2026-10-21;
// the old ALFRED_CODE_DOCS_BLOCK / _GATE / _ASK at 0 still do for the 2.x line - hook-prelude.mts partOff).
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { docsSessionState } from './docs-session-state.mts';
import type { Prelude, HookInput, ShellReader, PreferencesSession, Docs } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { BUDGETED_EVENTS, HANDBACK_TOOL, HOOK_BUDGET_MS, LEGACY_DOCS_ROOT, LEGACY_PART } from './docs-session-constants.mts';
import { docsOff, loadState, phase, rearmMembers, toPosix } from './docs-session-store.mts';
import { asFileTool, emit, entryOf, entryTail, log, workspaceDocsLines } from './docs-session-record.mts';
import { sessionStart, slowRow, sweepStrandedRoot } from './docs-session-start.mts';
import { durableOf } from './docs-session-domains.mts';
import { garbageRecordLines, recordUntracked } from './docs-session-ledger.mts';
import { subagentStart } from './docs-session-subagent.mts';
import { handback, subagentStop } from './docs-session-seats.mts';
import { planFolderWrite, stampAfterTimeoutWrite } from './docs-session-writes.mts';
import { seatHold, stampedPlanWrite } from './docs-session-hold.mts';
import { memberDocsHint, preToolUse } from './docs-session-pretool.mts';
import { stop } from './docs-session-stop.mts';
export { docsRootEnv, toPosix, loadState, sweepOldState, saveState } from './docs-session-store.mts';
export { stashMoves, pathsUnder, otherSessionWrites, asFileTool, runSpan, claimedBySpan } from './docs-session-record.mts';
export { sweepRecords, sectionRefs } from './docs-session-ledger.mts';
export { writeTargets, unknownRoots } from './docs-session-targets.mts';
const ENTRY_FILE = fileURLToPath(new URL('./docs-session.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running - envOf falls back to the bare ALFRED_CODE_ read (pre-2.0.0 behaviour) the same
// way, so a skewed copy (this hook beside an older or missing engine/prelude) still orients instead
// of crashing.
docsSessionState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
docsSessionState.unattended = () => false;
// The Stop chain (hook-prelude.mts stopHeldThisCycle): without the prelude, any continuation stands down - the old reading.
docsSessionState.stopHeld = (input) => !!(input && input.stop_hook_active);
docsSessionState.markHeld = () => {};
// A part's off switch (hook-prelude.mts partOff); with no prelude, the old per-part keys alone.
docsSessionState.partOff = (hook, part) => docsSessionState.envOf(process.env, LEGACY_PART[part]) === '0';
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = (require('./hook-prelude.mts') as Prelude);
    docsSessionState.envOf = prelude.envOf;
    docsSessionState.unattended = prelude.unattended || docsSessionState.unattended;
    if (prelude.stopHeldThisCycle) {
      docsSessionState.stopHeld = (input) => prelude.stopHeldThisCycle('docs-session', input);
      docsSessionState.markHeld = (input) => prelude.markStopHeld('docs-session', input);
    }
    docsSessionState.partOff = prelude.partOff || docsSessionState.partOff;
    off = prelude.standDown('docs-session');
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}
docsSessionState.PROCESS_START = Date.now() - Math.round(process.uptime() * 1000);
// Run in-process by the shell dispatcher, this script's own run starts at `GUARD_START`: its slow row counts from there, so
// the dispatcher's boot and the guards ahead of it stay on the dispatcher's own slow row. The budget still counts from the
// process start, which the host's hook timeout counts from.
docsSessionState.OWN_START = (global as { GUARD_START?: number }).GUARD_START ?? docsSessionState.PROCESS_START;
docsSessionState.DEADLINE = null;
docsSessionState.PHASES = {};
const readInput = (): HookInput => { try { const v = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
// Stage 6: a call under a joined member keeps that member's gate in the session's `-m-<key>` file (MEMBER); HOME is the
// start project, whose write record and ledgers the call still writes; PATH_LINE opens the member's denial.
docsSessionState.MEMBER = '';
docsSessionState.MEMBER_REL = '';
docsSessionState.PATH_LINE = '';
docsSessionState.HOME = null;
docsSessionState.OWNER = null;
docsSessionState.swept = false;
// Stage 6 entry push: the member's orientation, once per actor and member - the claim an exclusive-create file
// (EEXIST drops the piece; any other failure sends it), the text fitted to 5,000 with the path line by a lower block cap.
docsSessionState.ENTRY = null;
docsSessionState.WROTE = false;
// W4.1: the advice line of a write at a workspace root, said at the end of the run when no denial went out.
docsSessionState.HINT = '';
// The untracked-at-start line rides the SessionStart block when there is one, and goes out alone when there is not.
docsSessionState.startNote = '';
// SHELL ROUTE: which tools carry a shell command (Bash, PowerShell, Monitor) is shell-writes.mts's one list,
// shipped beside this hook on both routes. Judging only `Bash` left the first-change gate open on every Windows
// session and earned a doc read through PowerShell no consult credit; a copy that runs before the module lands
// judges the file tools alone.
docsSessionState.isShellTool = () => false;
docsSessionState.shellReader = null;
try { docsSessionState.shellReader = require(path.join(import.meta.dirname, 'shell-writes.mts')) as ShellReader; ({ isShellTool: docsSessionState.isShellTool } = (docsSessionState.shellReader as ShellReader)); } catch { /* see above */ }
// Each bind imports the engine afresh (a query-suffixed URL), so it evaluates against the new CLAUDE_PROJECT_DIR.
let docsLoads = 0;
async function main(): Promise<void> {
  const input = asFileTool(readInput());
  const event = input.hook_event_name;
  if (!event) return;
  // GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
  let cursorOff = false;
  try { cursorOff = (require('./hook-prelude.mts') as Prelude).cursorStandDown(input, ENTRY_FILE); } catch { /* no prelude: run */ }
  if (cursorOff) return;
  let root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  if (BUDGETED_EVENTS.has(event)) docsSessionState.DEADLINE = docsSessionState.PROCESS_START + HOOK_BUDGET_MS;
  docsSessionState.RUN = { root, input };
  const start = root;
  process.env.CLAUDE_PROJECT_DIR = root;
  // before the domain gate: a plan file lives under the docs root whether or not a domain does
  if (event === 'PreToolUse' && planFolderWrite(input, root)) return;
  if (event === 'PreToolUse' && stampedPlanWrite(input, root)) return;
  if (event === 'PreToolUse' && stampAfterTimeoutWrite(input, root)) return;
  if (event === 'SessionStart') {
    const stranded = sweepStrandedRoot(root);
    if (stranded !== null) log(root, input, { event: 'stranded-root', from: LEGACY_DOCS_ROOT, files: stranded });
    docsSessionState.startNote = [phase('untracked', () => recordUntracked(input, root)), ...garbageRecordLines(input, root)].filter(Boolean).join('\n');
    if (input.source === 'compact' || input.source === 'clear') rearmMembers(input, input.source === 'clear');
  }
  // Stage 6: a call whose file sits in a joined member is judged by that member's docs and gate (preferences-session-members.mts
  // ownerOf, loaded only when the start's chain lists a member); a member with no durable docs leaves it to the start.
  let member: { root: string, rel: string, key: string } | null | undefined = null;
  let undo: (() => void) | null = null;
  let rel = '';
  if (event === 'PreToolUse' && layout && typeof layout.hasMembers === 'function' && layout.hasMembers(start)) {
    try { const ps = (require('./preferences-session-command.mts') as PreferencesSession); docsSessionState.OWNER = ps.ownerOf(input, start); member = docsSessionState.OWNER && docsSessionState.OWNER.member;
      if (member) { rel = toPosix(path.relative(layout.realpathOrSelf(start), member.root)); docsSessionState.PATH_LINE = ps.pathLine(rel); } } catch {}
    if (member) undo = layout.enterMember(member.root);
    try { if (member && (require('./hook-prelude.mts') as Prelude).hookDisabled('docs-session')) return (undo as () => void)(); } catch {}
  }
  const bind = async (m: { root: string, key: string } | null): Promise<Docs> => {
    root = m ? m.root : start; docsSessionState.MEMBER = m ? m.key : ''; docsSessionState.HOME = m ? start : null; docsSessionState.MEMBER_REL = m ? rel : '';
    if (!m) { docsSessionState.OWNER = null; docsSessionState.PATH_LINE = ''; }
    process.env.CLAUDE_PROJECT_DIR = root; return budgeted(await import(pathToFileURL(path.join(import.meta.dirname, 'docs-command.mts')).href + '?root=' + (++docsLoads)));
  };
  // On the PLUGIN route this hook runs from the marketplace clone, where docs.js and
  // history.js are both tracked - so a never-set-up project under a user-scope core never reaches
  // this line (M1, R47 fix round 1: the require always resolves there). The case that CAN happen is
  // a partial or skewed copy on the HOOKS COPY ROUTE (ALFRED_CODE_HOOKS_VIA_PLUGIN=false), where
  // docs.js failed to land beside this file - exit silently for exactly THAT missing-module case,
  // like every other fail-open path here: the missing file is a docs engine file, named in the message's own quotes (the importer
  // after it is no part of the match, and an apostrophe inside the path is part of it). A syntax error, a missing module that is no engine file or any other load failure in a
  // PRESENT engine is a genuine bug and must surface on stderr, not be swallowed.
  let docs;
  try { docs = member ? await bind(member) : budgeted(await import(pathToFileURL(path.join(import.meta.dirname, 'docs-command.mts')).href)); if (member && !durableOf(docs).length) { (undo as () => void)(); docs = await bind(null); } }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND' && /Cannot find module '(?:[^']|'(?! imported from))*[\\/]docs-(?!session)[a-z]+\.mts'/.test((e as Error).message)) return; throw e; }
  if (docsSessionState.MEMBER && input.tool_name !== HANDBACK_TOOL && !docsOff('block')) docsSessionState.ENTRY = entryOf(input, root, docs);
  // before the domain gate: a first capture writes architecture/ before any domain exists
  if (event === 'PreToolUse' && seatHold(input, root, docs)) return;
  if (event === 'PreToolUse') docsSessionState.HINT = memberDocsHint(input, root, docs);
  // A domain is any top-level folder under the docs root holding a watch.json (architecture counts even
  // without one - see docs.js's own domains()). A project whose docs are preferences/ and awareness/,
  // with no architecture/ at all, must still get the SessionStart block, the gate and the finish ask - so the
  // whole-hook gate reads every domain, not one hardcoded folder. An empty list is still the right reason to
  // return: nothing under the docs root declares itself a domain. A RECOMPUTED domain (docs.js recomputed - quality/'s
  // assessment, rewritten from the code at each capture) does not count: alone it gets no start block, gate or ask.
  if (!durableOf(docs).length) {
    // R5: a child whose own docs declare nothing durable still learns where its workspace root's docs are.
    const ws = event === 'SessionStart' && !docsOff('block') ? workspaceDocsLines(input, root, docs) : [];
    if (ws.length) emit('SessionStart', ws.join('\n'));
    return;
  }
  const state = loadState(input.session_id);
  if (event === 'SessionStart') return sessionStart(input, root, docs, state);
  if (event === 'SubagentStart') return subagentStart(input, root, docs);
  if (event === 'SubagentStop') return subagentStop(input, root, docs);
  if (event === 'PreToolUse' && input.tool_name === HANDBACK_TOOL) return handback(input, root, docs);
  if (event === 'PreToolUse') return preToolUse(input, root, docs, state);
  if (event === 'Stop') return phase('stop', () => stop(input, root, docs, state));
}
// The engine cut to this run's deadline; an older engine with no budget runs as before.
function budgeted(docs: Docs): Docs {
  if (docsSessionState.DEADLINE !== null && typeof docs.setDeadline === 'function') docs.setDeadline(docsSessionState.DEADLINE);
  docsSessionState.DOCS = docs;
  return docs;
}
// What slowRow (docs-session-start.mts) reads for its one probe row of a slow run or one the budget cut.
docsSessionState.RUN = null;
docsSessionState.DOCS = null;
// PF1 (spec 6, D12): a plan folder's status.json and scoring.json are written by their scripts only, and its approved
// Markdown is frozen. By shape - <plans>/<id>/ holding <id>.md - so a workspace member's plan is held with no member
// lookup, and for any actor. The JSON denial stands whatever the file holds (R31); the approval denial reads the status
// and fails open on anything it cannot read. A folder with no Markdown is no plan (R32). (The denial is in docs-session-writes.mts.)
docsSessionState.planStatusMod = undefined;
// The capture's preference reader deadScopeRows (docs-session-finish.mts) loads: undefined until it was tried, null where there is none.
docsSessionState.prefsReader = undefined;
// The dead rows the witness read of this same Stop found (scopesMayBeDead's miss): taken here instead of listing the
// tree a second time (final review m8). Null on a cache hit, which reads the tree once below.
docsSessionState.deadFromWitnesses = null;
// The run starts after module evaluation, so a later require of this file never meets a main still running. shell-guards
// awaits `ran` when it runs this guard in-process.
async function runMain(): Promise<void> {
  try { await main(); entryTail(); if (docsSessionState.HINT && !docsSessionState.WROTE && !docsSessionState.ENTRY) emit('PreToolUse', docsSessionState.HINT); if (docsSessionState.startNote) { const note = docsSessionState.startNote; docsSessionState.startNote = ''; emit('SessionStart', note); } slowRow(); }
  catch (error) { process.stderr.write(`docs-session: ${(error as Error).message}\n`); }
}
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(runMain) : undefined;
