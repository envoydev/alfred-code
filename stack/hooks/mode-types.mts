// mode-types.mts - the shapes of a typed mode switch: what the hook hands in, the session's record and what came of it.
import type { ApprovalStamp, Prelude } from './guard-fresh-session-start-types.mts';

export type Payload = Record<string, unknown>;
// What the hook that applies a switch hands in: the payload, the checkout, the prelude it loaded and its own ledger, the run's
// stamp and marker file (null in the reminder, which switches no run) and the session's model.
export interface ModeHost { payload: Payload; root: string; prelude: Prelude; ledgerRow(fields: Record<string, unknown>): void; sessionModelId(): string | null; stamp: ApprovalStamp | null; markerFile: string | null }

export interface ScoringWrite { flag: string; level: number | null; rounds: number | null; end: string | null; stall: number | null; floor: boolean }
export type ModeName = 'auto-run' | 'auto-compact' | 'scoring' | 'guard-level';
// `shut`: the time of the last closing word of a mode, which a switch that ran beside it must not undo.
export interface QueueRecord { offset: number; typed: Partial<Record<ModeName, number>>; words: Partial<Record<ModeName, string>>; said: Partial<Record<ModeName, number>>; shut?: Partial<Record<ModeName, number>> }
export interface Applied { line: string; outcome: 'written' | 'said' | 'again' | 'older' | 'busy' | 'refused'; saved?: string }   // saved: what a write adds to the scoring line
export interface Queued { offset: number; rowAt: number; text: string; noWait?: boolean }   // offset: the byte after the row; rowAt: its first byte; noWait: another's lock already stood
export interface Standing { own: Waiting | null; blank: number | null }      // blank: the time of a held row with no text
export interface Waiting { at: number; time: number }                        // at: the first byte of the enqueue row
export type Route = 'prompt' | 'queue';
