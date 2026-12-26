// docs-session-stop.mts - the Stop route: what the session itself changed, and the one finish ask over the sections that change hits.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import { docsSessionState } from './docs-session-state.mts';
import type { DeadScope, Docs, Hit, HookInput, Snapshot, State } from './docs-session-types.mts';
import { ASK_SECTIONS, MAIN_ACTOR, MAX_DEFERS, SUMMARY_LAST } from './docs-session-constants.mts';
import { docsOff, loadAgent, saveState, tmpEntries } from './docs-session-store.mts';
import { claimedBySpan, log, noteStop, otherActorWrites, otherSessionWrites } from './docs-session-record.mts';
import { isRecomputedDomain, noWatch } from './docs-session-domains.mts';
import { blockRow, unattendedRow } from './docs-session-block.mts';
import { askPools, setAfter } from './docs-session-ledger.mts';
import { captureSaw, changedWhileIdle, deadScopeRows, finishAsk, liveBackgroundWork, scopesMayBeDead } from './docs-session-finish.mts';
// The same check for work done outside any subagent - and the only cover skills have, since a skill has no end
// event of its own and its work lands here.
export function stop(input: HookInput, root: string, docs: Docs, state: State) {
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
