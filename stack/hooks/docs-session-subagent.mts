// docs-session-subagent.mts - the SubagentStart route: the snapshot a seat's own ask compares against, and the orientation it is told.
// A part of docs-session-command.mts.
import type { Docs, HookInput } from './docs-session-types.mts';
import { NO_DOCS_SEATS } from './docs-session-constants.mts';
import { agentKey, docsOff, loadAgent, saveState } from './docs-session-store.mts';
import { emit, orientation } from './docs-session-record.mts';
import { integrityLine } from './docs-session-start.mts';
export function subagentStart(input: HookInput, root: string, docs: Docs) {
  if (NO_DOCS_SEATS.has(input.agent_type)) return;
  // The snapshot is what makes the finish ask possible, and it is NOT the orientation block: the block's switch
  // must not blind the ask, and the ask's switch must not cost a snapshot nobody will read.
  if (!docsOff('ask')) {
    const key = agentKey(input);
    const a = loadAgent(input.session_id, key);
    // Only the first start writes it: where two seats fold onto one key, the earlier snapshot keeps both their
    // changes in view instead of hiding the first agent's work behind the second's start.
    if (!a.snapshot) { try { a.snapshot = docs.snapshot(); } catch { /* no snapshot: the seat is asked nothing */ } saveState(input.session_id, a, key); }
  }
  // A seat reads the same docs, so it is told the same repair line the session start carries (loading audit G8).
  if (!docsOff('block')) emit('SubagentStart', [...orientation(root, docs), integrityLine(docs)].filter(Boolean).join('\n'));
}
