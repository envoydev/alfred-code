// The shapes of reply-budget.mts: a transcript's entry as far as the check reads it, and what the check gives.
export type { ContentPart, TranscriptEntry } from './typed-request-types.mts';
export interface Exchange { reply: string; request: string | null; turnRunning: boolean }
export interface ReplyCheck { requestFound: boolean; note: string | null }
export interface Tail { text: string; reachedStart: boolean }
