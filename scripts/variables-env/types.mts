// The shapes of `variables.js env`: the catalog's rows, the state each reads as, and the seam its child processes go through.
import type { VIEWS } from './view-constants.mts';

/** The one seam for a child process: the CLI spawns it, a test hands in a stub. */
export type Runner = (argv: string[], opts: { timeoutMs: number; cwd?: string }) => { status: number | null; stdout: string; stderr: string };
export type Env = NodeJS.ProcessEnv;
/** A walk's view of the rows, as `--for` names it. */
export type View = (typeof VIEWS)[number];

export type EnvState = 'ok' | 'introduced' | 'probed' | 'workspace' | 'no-seed' | 'invalid' | 'renamed-from' | 'retired' | 'leftover' | 'mode' | 'group-off' | 'secret' | 'other';
// `old` rides a renamed-from row: the old spelling with the value and source it is held at (presence only for a credential-shaped one),
// which `status` lists as its own row. `extra` marks a key the catalog does not list. `fix` is the catalog's default and `groupOff` its off value, for the views.
export interface EnvRow { key: string; state: EnvState; detail: string; value: string; source: string; ridesWith: string; what: string; notServed?: string; old?: { key: string; value: string; source: string }; extra?: true; fix?: string; groupOff?: string }
export interface EnvReport { rows: EnvRow[]; notes: string[] }

export interface Validate { type?: string; values?: string[]; min?: number; max?: number; off?: string; follow?: string }
export interface CatalogRow { key: string; default?: unknown; renamed_from?: string; seed?: boolean; list?: boolean; group_off?: string; asked_with?: string; secret?: boolean; what?: string; validate?: Validate }
export interface Migration { why?: string; remove_settings_env?: { key: string }; fold_settings_env?: { key: string; when_value?: string; into?: string; entry?: string } }

/** One file a value may be held in, in the order a value is taken. */
export interface Layer { label: string; file: string; values: Record<string, unknown> }
/** A value and where it was read. */
export interface Held { value: string; source: string }
export interface Values
{
    layers: Layer[];
    /** The account's settings.json. */
    account: string;
    /** A catalog row's value and source: the one `variables.js show` reads, or the settings files' where it never reads the key. */
    valueOf(row: CatalogRow): Held;
    /** A credential-shaped key's presence and source, never its value. */
    secretOf(key: string): Held;
    /** What a layer holds for `key`: its presence where the key is credential-shaped. */
    heldIn(layer: Layer, key: string): Held;
    isSecret(key: string): boolean;
}
export interface Cells { label: string; now: string; accept: string; reason: string }
export interface Ask { owner: EnvRow; members: EnvRow[] }
