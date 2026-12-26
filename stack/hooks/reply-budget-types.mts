// The shapes of reply-budget.mts: a transcript's entry as far as the check reads it, and what the check gives.
export interface ContentPart { type?: unknown; text?: unknown }
interface Origin { kind?: unknown }
export interface TranscriptEntry {
  type?: unknown;
  message?: { content?: unknown };
  attachment?: { type?: unknown; prompt?: unknown; origin?: Origin };
  origin?: Origin;
  isMeta?: unknown;
  isCompactSummary?: unknown;
}
export interface Exchange { reply: string; request: string | null; turnRunning: boolean }
export interface ReplyCheck { requestFound: boolean; note: string | null }
export interface Tail { text: string; reachedStart: boolean }
