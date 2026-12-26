// agent-cap-constants.mts - the named values of the agent cap (agent-cap.mts): the cap's range, the times an entry counts, the lock's times and the shape of an agent id.
// Values only: it imports nothing and reads nothing at load.
export const CAP_DEFAULT = 5;
export const CAP_MAX = 50;
export const PENDING_MS = 60 * 1000;
// The outer bound of a pending file the dispatch guard ASKED about: a user may take minutes to answer the prompt, and the file
// holds the slot until the call's result lands in the transcript (which releases it sooner) or this bound passes.
export const ASKED_MS = 10 * 60 * 1000;
// Just over the Bash tool's 10-minute cap; measured 2026-10-27 over 2,289 subagent transcripts: 26 working gaps past it.
export const ACTIVE_MS = 12 * 60 * 1000;
export const STOPPED_KEEP_MS = 2 * 60 * 1000;
// A hand-back's own PostToolUse rows land up to 3.65 s after it (final review M1, 183 subagent transcripts): later is a hold.
export const SENT_BACK_MS = 5000;
export const LOCK_RETRY_MS = 20;
export const LOCK_WAIT_MS = 1500;
export const LOCK_STALE_MS = 5000;
export const TYPES_SHOWN = 8;
// The harness's own agent id: every one of 4,583 local subagent transcripts (2026-10-27) is named agent-a<16 hex>. A
// SendMessage `to` of that shape naming no counted agent is a resume even when its stopped file is gone; another shape
// (a name, a teammate) is out of model, so a changed id format falls back to the registry alone.
export const AGENT_ID = /^a[0-9a-f]{16}$/;
// The codes a create of a held lock fails with. On Windows a lock being deleted while another process stats it is 'delete
// pending', and its create fails EPERM (EBUSY on a sharing violation): held, not absent (CI windows-2025, 2026-10-27: 6 of 8
// dispatches passed a cap of 5).
export const LOCK_HELD: ReadonlySet<string | undefined> = new Set(['EEXIST', 'EPERM', 'EBUSY']);
