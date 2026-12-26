// docs-session.js - makes the project's docs (every domain under the docs root) the starting point of a session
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
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { docsSessionState } from './docs-session-state.mts';
import type { Prelude, HookInput, ShellReader, PreferencesSession, Docs, State, Hit, DeadScope, Snapshot } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { ASK_SECTIONS, HOOK_BUDGET_MS, LEGACY_DOCS_ROOT, MAIN_ACTOR } from './docs-session-constants.mts';
import { docsOff, loadAgent, loadState, phase, rearmMembers, saveState, tmpEntries, toPosix } from './docs-session-store.mts';
import { asFileTool, claimedBySpan, emit, noteStop, entryOf, entryTail, log, otherActorWrites, otherSessionWrites, workspaceDocsLines } from './docs-session-record.mts';
import { sessionStart, slowRow, sweepStrandedRoot } from './docs-session-start.mts';
import { askPools, durableOf, garbageRecordLines, isRecomputedDomain, recordUntracked, setAfter, subagentStart } from './docs-session-ledger.mts';
import { handback, subagentStop } from './docs-session-seats.mts';
import { blockRow, noWatch, planFolderWrite, stampAfterTimeoutWrite, unattendedRow } from './docs-session-writes.mts';
import { seatHold, stampedPlanWrite } from './docs-session-hold.mts';
import { memberDocsHint, preToolUse } from './docs-session-pretool.mts';
import { captureSaw, changedWhileIdle, deadScopeRows, finishAsk, liveBackgroundWork, scopesMayBeDead } from './docs-session-finish.mts';
export { docsRootEnv, toPosix, loadState, sweepOldState, saveState } from './docs-session-store.mts';
export { stashMoves, pathsUnder, otherSessionWrites, asFileTool, runSpan, claimedBySpan } from './docs-session-record.mts';
export { sweepRecords, sectionRefs } from './docs-session-ledger.mts';
export { writeTargets, unknownRoots } from './docs-session-seats.mts';
export { consultedBy } from './docs-session-writes.mts';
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
const LEGACY_PART = { block: 'DOCS_BLOCK', gate: 'DOCS_GATE', ask: 'DOCS_ASK' };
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
const BUDGETED_EVENTS = new Set(['SessionStart', 'PreToolUse', 'Stop', 'SubagentStart', 'SubagentStop']);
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
  // Stage 6: a call whose file sits in a joined member is judged by that member's docs and gate (preferences-session.js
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
// The agent that made a change is the only context that knows why it was made - the main session usually does not -
// so the ask lands with that agent, once, for the files THAT agent changed (its start snapshot against the tree now).
// WHEN it lands decides whether it counts: a seat reports through its SubagentHandback tool call, and the report is
// with the caller the moment that call returns. Asked at SubagentStop, all 48 asks of two weeks came after the hand-back
// and 41 of them were the transcript's last row - nothing acted on them (deep hooks review 2026-10-16). So the ask is a
// PreToolUse deny of the FIRST hand-back that owes one (the seat stays in its turn, answers, and sends the report again
// with the docs line), and SubagentStop asks only a seat that stopped without a hand-back. PreToolUse fires on that tool:
// 35 hook runs recorded in seat transcripts. Cursor has no such tool, so its seats keep the SubagentStop route. (The routes are
// `handback` and `subagentStop` in docs-session-seats.mts.)
const HANDBACK_TOOL = 'SubagentHandback';
// The section refs a plan's `Oriented:` lines name that the engine resolves - `project-structure#inventory, PROJECT-CAPABILITIES#build,
// PROJECT-CODE-PREFERENCES.md lines 30-99` gives the first two. The first 64KB of the plan is read, where its header sits.
docsSessionState.ORIENTED_LINE = /^[\s>*_-]*Oriented\**\s*:(.*)$/gim;
// PF1 (spec 6, D12): a plan folder's status.json and scoring.json are written by their scripts only, and its approved
// Markdown is frozen. By shape - <plans>/<id>/ holding <id>.md - so a workspace member's plan is held with no member
// lookup, and for any actor. The JSON denial stands whatever the file holds (R31); the approval denial reads the status
// and fails open on anything it cannot read. A folder with no Markdown is no plan (R32). (The denial is in docs-session-writes.mts.)
docsSessionState.planStatusMod = undefined!;
// The warning block leads, the ask block follows - never merged into a single confusing one, and the
// warning never borrows a command from its neighbour, because none of the lines it prints ever comes from
// askLines (docs-session-pretool.mts), which finishAsk in docs-session-finish.mts assembles. An ask can be discharged with one reply ('docs ok') and ends the turn as far as a reader can
// tell; a warning can never be discharged at all. Printing it after that affordance would let a reader who
// answers the ask stop reading before ever reaching it, so the undischargeable half comes first.
// At Stop the reply to this block IS the session's last message - the one a print or SDK host reads, and the one a
// person scrolls back to - so it asks for the summary after the docs line (pilot 4: all 8 flow cells ended on
// 'docs ok'). A seat's reply at SubagentStop is its report to the caller and keeps the shape it has.
const SUMMARY_LAST = [
  'This reply is your last message, so it carries the task summary: the docs line first (docs ok, or',
  'the section you rewrote), then what you did in at most three lines.',
];
// Work this session launched that is still out at Stop, from the harness's own registry - the Stop payload's
// `background_tasks` (code.claude.com/docs/en/hooks, 'Stop input': empty when nothing is in flight; the stop contract
// reads the same field). Any unsettled entry counts: a watch that resumes the build is the pause this defers for. No
// registry in the payload (an older Claude Code) reads as none, the old behaviour. (The reader is liveBackgroundWork in
// docs-session-finish.mts.)
const MAX_DEFERS = 3;
// A code or architecture preference entry whose Scope: reaches no file (D4 of the docs-watch spec): the capture's own
// reader decides (preferences.js deadScopes, beside these hooks where preferences-session.js finds it). The user's words
// are never rewritten - the close names the entry. No copy, a throw or no row adds nothing.
docsSessionState.prefsReader = undefined!;
// The dead rows the witness read of this same Stop found (scopesMayBeDead's miss): taken here instead of listing the
// tree a second time (final review m8). Null on a cache hit, which reads the tree once below.
docsSessionState.deadFromWitnesses = null;
// The same check for work done outside any subagent - and the only cover skills have, since a skill has no end
// event of its own and its work lands here.
function stop(input: HookInput, root: string, docs: Docs, state: State) {
  // Once per session (state.asked); a continuation a SIBLING Stop hook caused is judged, since what it rewrote is this
  // session's change too (hook-prelude.mts, the Stop chain - audit 2026-10-08 S1).
  if (docsOff('ask')) return;
  // The Stop closes the turn's run spans and notes live background work (noteStop): both read by claimedBySpan.
  const stopAt = Date.now();
  noteStop(input.session_id, MAIN_ACTOR, stopAt, liveBackgroundWork(input));
  if (docsSessionState.stopHeld(input) || state.asked || !state.snapshot) return;
  if (typeof docs.askRef !== 'function') return;
  // Nothing watched and no dead Scope: to name, nothing to ask: the tree diff it would pay for (47-261ms, every turn)
  // can only end in no hit (audit 2026-10-08).
  const watched = !noWatch(docs);
  let scopeRows = null;
  if (!watched && !scopesMayBeDead(root, state, input.session_id)) return;
  let changed;
  let hits: Hit[] = [];
  let rcHits: Hit[] = [];
  let dead: DeadScope[] = [];
  try {
    changed = docs.changedSince(state.snapshot);
    if (!changed.files.length && !changed.dirs.length) return;
    // What the SESSION answers for: what it wrote ITSELF - a skill's work is main-session work, and its tool events
    // carry no agent id - plus every change no actor claimed at all, which is how a script's output and a write
    // through a tool this hook is not wired on still get asked about. What a SEAT wrote is that seat's to answer
    // for and it was already asked there; repeating it here is the same block twice in a row, which is how a gate
    // earns itself a `docs-session:ask` off switch. Attribution, not a subtraction: the session is asked about its own
    // later change to a section a seat answered for earlier.
    const main = loadAgent(input.session_id, MAIN_ACTOR);
    const mine = new Set(main.wrote || []);
    const entries = tmpEntries();
    const seats = otherActorWrites(input.session_id, MAIN_ACTOR, entries);
    // a change another session on this checkout recorded as its own write is that session's to answer for: logged, not asked
    const others = otherSessionWrites(input.session_id, root, state.snapshot.at, entries);
    const theirs = changed.files.filter((f) => !mine.has(f) && !seats.has(f) && others.has(f));
    if (theirs.length) log(root, input, { event: 'changed-by-other-session', files: theirs.slice(0, 5) });
    // a change this session only moved with git stash (stashMoves) was authored elsewhere: logged, not asked
    const moved = new Set(main.moved || []);
    const stashed = changed.files.filter((f) => !mine.has(f) && !seats.has(f) && !others.has(f) && moved.has(f));
    if (stashed.length) log(root, input, { event: 'changed-by-git-stash', files: stashed.slice(0, 5) });
    // an unclaimed change counts only when this session ran a command that may write (recordRun); in a session that only
    // read and edited through its tools, it is another writer's - logged, not asked
    const unclaimed = (f: string): boolean => !seats.has(f) && !others.has(f) && !moved.has(f);
    // ... and only when the change falls inside one of its own run spans (recordRun, W2.3): a file a sibling session or the
    // user changed outside every run of this session is no change of this session's. A file with no mtime (deleted) or one
    // that cannot be read, and a state with no span, keep the old claim.
    const inRun = (f: string): boolean => {
      if (!main.ran) return false;
      let mtime = NaN;
      try { mtime = fs.statSync(path.join(root, f)).mtimeMs; } catch { /* no mtime: claimedBySpan reads the old rule */ }
      return claimedBySpan(main.runs, main.ran, mtime, stopAt, main.sawBackground === true);
    };
    const free = changed.files.filter((f) => !mine.has(f) && unclaimed(f));
    const ranIn = new Set(free.filter(inRun));
    const unrun = free.filter((f) => !ranIn.has(f));
    if (unrun.length) log(root, input, { event: 'changed-unclaimed', files: unrun.slice(0, 5) });
    const claimed = changed.files.filter((f) => mine.has(f) || ranIn.has(f));
    // an unclaimed change made while the session sat idle is the user's own, outside this session: logged, not asked
    const outside = changedWhileIdle(root, claimed.filter((f) => !mine.has(f)), input.transcript_path);
    if (outside.size) log(root, input, { event: 'changed-outside-session', files: [...outside].slice(0, 5) });
    const files = claimed.filter((f) => !outside.has(f));
    const dirs = changed.dirs.filter((d) => files.some((f) => f.startsWith(`${d}/`)));
    // A seat was never asked a recomputed section, so the close asks it over the seats' files too.
    const seatFiles = changed.files.filter((f) => seats.has(f) && !others.has(f) && !files.includes(f));
    const gone = [...files, ...seatFiles].filter((f) => !fs.existsSync(path.join(root, f)));
    if (gone.length) {
      if (!scopeRows) scopeRows = deadScopeRows(root);
      dead = scopeRows.filter((r) => gone.some((f) => r.matches(f)));
    }
    if (!files.length && !dirs.length && !seatFiles.length && !dead.length) return;
    if (watched) {
      hits = docs.watchHits(files, dirs).filter((h) => !isRecomputedDomain(docs, h.domain));
      if (typeof docs.refRecomputed === 'function') {
        const all = [...files, ...seatFiles];
        rcHits = docs.watchHits(all, changed.dirs.filter((d) => all.some((f) => f.startsWith(`${d}/`))))
          .filter((h) => isRecomputedDomain(docs, h.domain) && !captureSaw(root, docs, h, (state.snapshot as Snapshot).at));
      }
    }
  } catch { return; }
  if (!hits.length && !rcHits.length && !dead.length) return;
  const answered = setAfter(root, [...new Set([...hits, ...rcHits].flatMap((h) => h.files))]);
  const { asks, warnings } = hits.length || rcHits.length ? askPools(docs, hits, ASK_SECTIONS, answered, rcHits) : { asks: [], warnings: [] };
  if (!asks.length && !warnings.length && !dead.length) return;
  const files = [...new Set([...hits, ...rcHits].flatMap((h) => h.files))];
  for (const f of [...new Set(changed.files)]) if (!files.includes(f) && dead.some((r) => r.matches(f))) files.push(f);
  const deadIds = dead.map((r) => `${r.file} ${r.id}`);
  // Nobody at the terminal (hook-prelude.mts unattended): the ask would only turn the final answer into
  // 'docs ok' (8 of 12 print-mode cells, pilot 2). Logged, never made.
  if (docsSessionState.unattended(input)) {
    log(root, input, { event: 'ask-skipped', why: 'unattended', sections: asks.map((r) => r.id), deadScopes: deadIds, files: files.slice(0, 5) });
    unattendedRow(root, input, 'docs finish ask');
    return;
  }
  // A turn that ends while work this session launched still runs is a PAUSE, not the close: the ask waits for a later
  // Stop, since it is made once per session and spent here it never reaches the real close (audit 2026-10-20 C25,
  // 5e550078: 'coded, but I can't build or test it yet' under a background watch drew 10 messages of doc edits at ~310k
  // for code that had not built). At most MAX_DEFERS times, so a server left running all session cannot silence it.
  if (liveBackgroundWork(input) && (state.deferred || 0) < MAX_DEFERS) {
    state.deferred = (state.deferred || 0) + 1;
    saveState(input.session_id, state);
    log(root, input, { event: 'ask-deferred', why: 'background work running', deferred: state.deferred, sections: asks.map((r) => r.id), deadScopes: deadIds, files: files.slice(0, 5) });
    return;
  }
  state.asked = true;
  saveState(input.session_id, state);
  const reason = finishAsk(docs, files, asks, warnings, SUMMARY_LAST, dead);
  log(root, input, { event: 'ask-update', sections: asks.map((r) => r.id), warnings: warnings.map((r) => r.id), deadScopes: deadIds, files: files.slice(0, 5), kinds: [...new Set([...hits, ...rcHits].map((h) => h.kind))] });
  blockRow(root, input, reason);
  docsSessionState.markHeld(input);
  process.stdout.write(JSON.stringify({ decision: 'block', reason })); // guard-ask: Stop hold
}
// The run starts after module evaluation, so a later require of this file never meets a main still running. shell-guards
// awaits `ran` when it runs this guard in-process.
async function runMain(): Promise<void> {
  try { await main(); entryTail(); if (docsSessionState.HINT && !docsSessionState.WROTE && !docsSessionState.ENTRY) emit('PreToolUse', docsSessionState.HINT); if (docsSessionState.startNote) { const note = docsSessionState.startNote; docsSessionState.startNote = ''; emit('SessionStart', note); } slowRow(); }
  catch (error) { process.stderr.write(`docs-session: ${(error as Error).message}\n`); }
}
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(runMain) : undefined;
