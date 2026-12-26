// The shapes the variables writer, its git half, its settings half and the update step's conversion pass between them.
import type { VariablesPos } from '../../stack/hooks/layout.mts';

export type Env = NodeJS.ProcessEnv;
type SettingsData = { env?: Record<string, unknown> | undefined, [key: string]: unknown };
export type LocalSettings = { file: string, data: SettingsData, text: string | null };
export type LocalWithEnv = { file: string, data: { env: Record<string, unknown>, [key: string]: unknown }, text: string | null };
export type CatalogRow = { key: string, default?: unknown };
export type IgnoreVerdict = { ignored: boolean, source?: string | undefined, line?: number | undefined, own?: boolean | undefined, unknown?: boolean | undefined, reason?: string | undefined };
// What git says of a file: 'tracked' (a teammate's project-scope install committed it), 'untracked' (git answered 1, or there
// is no repository at or above the file), or 'unknown' - git did not answer in a repository.
export type TrackedState = 'tracked' | 'untracked' | 'unknown';
export type Updates = Record<string, string | null>;
export type WriteOptions = { order?: readonly string[] | undefined, now?: (() => number) | undefined, sleep?: ((ms: number) => unknown) | undefined, retryMs?: number | undefined, staleMs?: number | undefined, rename?: ((from: string, to: string) => void) | undefined, held?: boolean | undefined, refuseTracked?: boolean | undefined };
export type WriteWhy = 'unwritable' | 'unreadable' | 'locked' | 'malformed' | 'held-elsewhere' | 'tracked';

// One variables file as read: `values` as the loader sees them. A dotenv file (the old variables file) fills `lines` (no line ending) and `eol`;
// a variables.json fills `data` (its object, null when absent or malformed), `malformed` (the parse error's line and column) and
// `text` (the file as written, its BOM kept, null when absent). `unreadable`: the file is there and its bytes cannot be read - a
// writer must not start from nothing then.
export type VariablesFile = { values: Record<string, string>, lines: string[], eol: string, data: Record<string, unknown> | null, malformed: VariablesPos | null, text: string | null, unreadable: boolean };

type ConvertScope = 'project' | 'user' | 'local';
type ConvertState = 'none' | 'converted' | 'merged' | 'left';
export interface ConvertOptions
{
    dataDir: string;
    scope: ConvertScope;
    projectRoot: string;
    log: (line: string) => void;
    // The stamp ledger's rows (env name -> valueHash) under the new label. The merge reads them to tell the stack's own seed from a user's value; the
    // caller moves the renamed rows (step 9) - the conversion leaves them as they are.
    ledgerRows: Record<string, string>;
    // Only the lock timings (`now`, `sleep`, `retryMs`, `staleMs`) - there is no write seam.
    timing?: Pick<WriteOptions, 'now' | 'sleep' | 'retryMs' | 'staleMs'> | undefined;
    // The one test seam: called with the variables.json path inside both locks, after step 8's write and before the read-back.
    afterWrite?: ((jsonFile: string) => void) | undefined;
}
export interface ConvertResult { state: ConvertState; keys: number; comments: number; reason?: string }
