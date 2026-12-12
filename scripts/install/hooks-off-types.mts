import type { LEDGER_KINDS } from './hooks-off-constants.mts';

export type LedgerKind = typeof LEDGER_KINDS[number];

// One settings file's view of the key: its stored value, its record, the ledger row for the key and the hash of the stored value.
export interface FileState { stored: unknown; byStack: unknown; ledgerHash: string | null; storedHash: string | null }

export interface MergeInput
{
    local: FileState;
    beneath: FileState;
    ledger: LedgerKind;
    derived: readonly string[];
    wired: readonly string[];
    added: readonly string[];
    walkAnswer: boolean;
    renamedHooks: Readonly<Record<string, string>>;
    protective: ReadonlySet<string>;
}

export interface MergeResult { write: { value: string; byStack: string | null } | null; remove: boolean; kept: string[] }

// What the installer gathers for the merge: the input without the two files, which `applyEnv` reads itself, plus the ledger rows.
export type HooksOffInputs = Omit<MergeInput, 'local' | 'beneath'> & { rows: { local: string | null; beneath: string | null } };
