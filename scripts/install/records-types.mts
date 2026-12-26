// The shapes of the record reader (install/records.mts).
import type { LEDGER_ROW } from './records-constants.mts';

export type Hashes = Record<string, string>;
export type RecordedHash = string | null | undefined;
export type RecordKindName = keyof typeof LEDGER_ROW;
export interface RecordView { skills: Hashes; agents: Hashes; rules: Hashes; ledgerHeld: boolean }
export interface Ledger { files?: unknown }
