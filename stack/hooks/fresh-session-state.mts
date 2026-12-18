// fresh-session-state.mts - the memo state of fresh-session.mts, as one cell (Rule S of the file-splits plan).
// The engine loads once and use(payload) starts each call afresh: use assigns every field, and the parts that read and write the fields keep no state of
// their own, so the memos live exactly as long as they did as module lets.
import type { Payload, Usage, IgnoredWindow, Ttl, TierKey } from './fresh-session-types.mts';
export type FreshSessionState = {
  payload: Payload;
  _modelId: string | null | undefined;
  _knownWindow: number | null | undefined;
  _ignored: IgnoredWindow | null | undefined;
  _started: number | null | undefined;
  _floor: number | null | undefined;
  _firstUsage: Usage | null | undefined;
  _ttl: Ttl | undefined;
  _settleRan: boolean;
  // set by fresh-session.mts at each load, from the environment: the trigger the settle part reads
  DEFAULT_AT: number;
  FRESH_AT: Record<TierKey, number>;
};
export const freshSessionState = {} as FreshSessionState;
