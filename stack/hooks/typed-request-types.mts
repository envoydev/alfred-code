// typed-request-types.mts - a transcript entry as far as typed-request.mts reads it. Nothing here runs.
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
