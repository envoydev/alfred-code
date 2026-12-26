// The shapes of the plugin-settings script (scripts/plugin-settings/).
import type { STATUS, SWITCHES, VALUE_FLAGS } from './constants.mts';

export type JsonObject = Record<string, unknown>;
type RowStatus = (typeof STATUS)[keyof typeof STATUS];
export type ValueFlag = (typeof VALUE_FLAGS)[number];
export type Switch = (typeof SWITCHES)[number];

/** One file a plugin's row patches, as meta/plugin-settings.json spells it. */
export interface CatalogTarget
{
    file: string;
    requires_path?: string;
    settings?: JsonObject;
    on_platform?: Record<string, JsonObject>;
    chosen_by?: Record<string, string>;
    why?: Record<string, string>;
}
export interface CatalogEntry
{
    targets?: CatalogTarget[];
}
export interface Catalog
{
    plugins: Record<string, CatalogEntry>;
}

/** One catalog leaf against the disk; `via` is the `chosen_by` path that made it the user's. */
export interface PlanRow
{
    key: string;
    want: unknown;
    have?: unknown;
    via?: string | undefined;
    status: RowStatus;
}
export interface PlannedTarget
{
    file: string;
    absolute: string;
    exists: boolean;
    why: Record<string, string>;
    rows: PlanRow[];
    skipped: string | null;
}
export interface ReportTarget
{
    file: string;
    exists?: boolean;
    rows: PlanRow[];
    skipped?: string | null | undefined;
}
export interface ApplyRow
{
    key: string;
    want: unknown;
    status: string;
}
export interface ApplyTarget
{
    file: string;
    absolute: string;
    rows: ApplyRow[];
    skipped?: string | null | undefined;
}

/** A target file as read: absent, an object with its text, or `bad` - there but no JSON object. */
export interface DocRead
{
    exists: boolean;
    doc?: JsonObject | null;
    text?: string;
    bad?: true;
}

/** One run's backup state: `done` once the copy is decided, `now` and `copy` for tests. */
export interface BackupRun
{
    done?: boolean;
    now?: Date;
    copy?: (source: string, destination: string, mode?: number) => void;
}
export interface ApplyResult
{
    written: number;
    changed: number;
    backup: string | null;
}

export type ParsedArguments = { ok: true; values: Partial<Record<ValueFlag, string>>; switches: ReadonlySet<Switch> } | { ok: false; error: string };
