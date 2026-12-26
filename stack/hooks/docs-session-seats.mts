// docs-session-seats.mts - the ask of a finished seat: its hand-back and stop routes.
// A part of docs-session-command.mts: subagentStop carries the Stop hold marker of tests/guard-ask-sweep.test.mts.
import type { HookInput, AgentState, Docs, Hit } from './docs-session-types.mts';
import { ASK_SECTIONS, UNKNOWN_SOURCE_WRITE } from './docs-session-constants.mts';
import { agentKey, docsOff, loadAgent, saveState } from './docs-session-store.mts';
import { log, otherActorWrites } from './docs-session-record.mts';
import { namedFirst, saidDocsOk, sectionRefs, setsSince } from './docs-session-ledger.mts';
import { isRecomputedDomain, isRecomputedRef, noWatch } from './docs-session-domains.mts';
import { blockRow, blockWrite } from './docs-session-block.mts';
import { finishAsk } from './docs-session-finish.mts';
// The row an answered ask writes. It states what HAPPENED to the sections we asked about - which of them the agent
// rewrote through `docs.js set` - and nothing claims to know what it meant. Logged once and nothing more: no dedupe rests
// on it, because an agent that simply went on and one that rewrote every section are otherwise the same event.
function answerRow(root: string, input: HookInput, a: AgentState, key: string, reply: unknown) {
  a.answered = true;
  saveState(input.session_id, a, key);
  const asked = a.asked || [];
  const rewrote = setsSince(root, a.askedAt, asked);
  // Three states because two cannot tell them apart: where several sections were asked about, rewriting one of
  // them is neither the job done nor nothing done, and that middle case is the one worth counting.
  const outcome = rewrote.length === 0 ? 'unchanged' : rewrote.length === asked.length ? 'rewritten' : 'partial';
  // Separate from `sections` on purpose (see the comment on a.warned below): a warning-only turn reads
  // sections: [], outcome: 'unchanged' - true, not false, but indistinguishable from a turn nothing ever
  // asked about at all. `warned` is what lets the block ledger tell the two apart without joining back
  // to the ask-update row that named them.
  log(root, input, { event: 'ask-answer', agent: key, via: a.via || 'stop', sections: asked, warned: a.warned || [], rewrote, outcome, saidDocsOk: saidDocsOk(reply) });
}
export function handback(input: HookInput, root: string, docs: Docs) {
  if (docsOff('ask') || !input.agent_id) return;
  const key = agentKey(input);
  const a = loadAgent(input.session_id, key);
  const report = (input.tool_input || {}).message;
  // the hand-back sent after our ask: it passes, and says what the ask came to
  if (a.blocked) { if (!a.answered) answerRow(root, input, a, key, report); return; }
  const reason = seatAsk(input, root, docs, a, key, HANDBACK_LAST);
  if (!reason) return;
  blockWrite(input, reason, 'update the docs the reason names, then send the hand-back again');
  blockRow(root, input, reason);
}
export function subagentStop(input: HookInput, root: string, docs: Docs) {
  if (docsOff('ask')) return;
  const key = agentKey(input);
  const a = loadAgent(input.session_id, key);
  // The stop our own block caused, or a seat asked at its hand-back that stopped without sending it again.
  if (input.stop_hook_active || a.blocked) {
    if (a.blocked && !a.answered) answerRow(root, input, a, key, input.last_assistant_message);
    return;
  }
  const reason = seatAsk(input, root, docs, a, key, SEAT_REPORT_LAST);
  if (!reason) return;
  process.stdout.write(JSON.stringify({ decision: 'block', reason })); // guard-ask: Stop hold
  blockRow(root, input, reason);
}
// The ask itself, shared by both routes: null when this agent owes none, else the reason - and the agent's state then
// records it (blocked, the asked ids, the instant), so neither route asks it twice. Each route writes the block row after its
// own verdict.
function seatAsk(input: HookInput, root: string, docs: Docs, a: AgentState, key: string, closing: string[]): string | null {
  // One block per agent, whatever it answered, and never one for an agent whose start was never seen: with no
  // snapshot there is nothing that says what this agent changed, and a guess would ask the wrong seat.
  if (a.blocked || !a.snapshot || typeof docs.askRef !== 'function') return null;
  // What THIS agent wrote, not what the tree did. `changedSince` is a whole-TREE diff, so a seat that opened nothing
  // was otherwise told it changed whatever the writer running BESIDE it changed - and this stack dispatches in
  // parallel by design. A seat that wrote nothing is silent (the brief's read-only seats, now true under parallel
  // dispatch); a seat that wrote is judged on its own files, and the tree still has to agree they CHANGED.
  const own = a.wrote || [];
  if (!own.length) {
    // Every route to a missed ask ends here: a tool event carrying no agent fields, a write through a tool this hook
    // is not wired on, the two events spelling the key differently, the write cap, a separator that never matched.
    // The block RATE is what says a gate earns its keep, so the silence is logged rather than looking like a gate
    // nobody needed. A read-only seat logs one row too - that is the same fact, honestly counted.
    log(root, input, { event: 'ask-skipped', why: 'no write attributed to this agent', agent: key, agentType: input.agent_type || '' });
    return null;
  }
  if (noWatch(docs)) return null;
  let changed;
  let hits: Hit[] = [];
  try {
    changed = docs.changedSince(a.snapshot);
    if (!changed.files.length && !changed.dirs.length) return null;
    let mineFiles;
    if (own.includes(UNKNOWN_SOURCE_WRITE)) {
      // A write the shell route could not name ('git apply', 'dotnet ef migrations add' with no --project). The seat
      // did write and nothing says what, so it answers for everything no OTHER actor claimed - which keeps it honest
      // about its own work without handing it the file a seat beside it wrote.
      const others = otherActorWrites(input.session_id, key);
      mineFiles = changed.files.filter((f) => !others.has(f));
    } else {
      const mine = new Set(own);
      mineFiles = changed.files.filter((f) => mine.has(f));
    }
    const mineDirs = changed.dirs.filter((d) => mineFiles.some((f) => f.startsWith(`${d}/`)));
    if (!mineFiles.length && !mineDirs.length) {
      log(root, input, { event: 'ask-skipped', why: 'nothing this agent wrote changed', agent: key, wrote: own.length });
      return null;
    }
    hits = docs.watchHits(mineFiles, mineDirs);
  } catch { return null; }
  if (!hits.length) return null;
  // Dedupe on the pair (agent, section), never the section alone: two agents in one run often touch the same
  // section, and the second is the one most likely to notice the first's rewrite only covered half the change.
  // A seat never answers for a recomputed section: its own loop recomputes it, and the close asks it (stop, rcHits).
  const durableHits = hits.filter((h) => !isRecomputedDomain(docs, h.domain));
  if (!durableHits.length) return null;
  const { asks, warnings } = sectionRefs(docs, namedFirst(docs, durableHits, (n) => !isRecomputedDomain(docs, n.domain)), ASK_SECTIONS, (id) => a.asked.includes(id) || isRecomputedRef(docs, id));
  if (!asks.length && !warnings.length) return null;
  // the seat answers for its durable hits alone, so the line names their files (R083)
  const files = [...new Set(durableHits.flatMap((h) => h.files))];
  const reason = finishAsk(docs, files, asks, warnings, closing);
  a.blocked = true;
  a.via = input.hook_event_name === 'PreToolUse' ? 'handback' : 'stop';
  // Only ASK ids: a warning can never appear in setsSince (the write refusal means `docs.js set` never
  // records one), so folding its id in here would only ever pull the outcome below toward 'partial' or
  // 'unchanged' for a section nothing was ever asking to be rewritten. Warning ids are tracked separately,
  // in a.warned, purely so the ask-answer row above can name them - never read back into an outcome.
  a.asked = [...a.asked, ...asks.map((r) => r.id)];
  a.warned = [...(a.warned || []), ...warnings.map((r) => r.id)];
  // The instant the ask was made, so a rewrite that landed before it is never counted as an answer to it.
  a.askedAt = new Date().toISOString();
  saveState(input.session_id, a, key);
  log(root, input, { event: 'ask-update', agent: key, agentType: input.agent_type || '', via: a.via, sections: asks.map((r) => r.id), warnings: warnings.map((r) => r.id), files: files.slice(0, 5), kinds: [...new Set(hits.map((h) => h.kind))] });
  return reason;
}
// A seat's reply is what its caller receives: the 'docs ok' line alone replaced a report whose contract ends on
// literal `status:` and `contract_version:` lines (the implementer seats), so the ask says to keep them (audit 2026-10-08).
const SEAT_REPORT_LAST = [
  'This reply is what your caller receives: the docs line first, then your report as your brief asks for it -',
  'its status: and contract_version: lines, where it has them, unchanged.',
];
// At the hand-back the report has not left yet: it goes again, with the docs line, once the ask is answered.
const HANDBACK_LAST = [
  'Your report was NOT delivered. Answer this first, then call SubagentHandback again: the docs line first',
  '(docs ok, or the section you rewrote), then your report unchanged - its status: and contract_version: lines,',
  'where it has them, as they were.',
];
