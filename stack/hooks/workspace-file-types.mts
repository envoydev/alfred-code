// workspace-file-types.mts - the record and view types of the workspace record reader. Part of the workspace-file engine, copied beside
// workspace-file.mts (HOOK_ENGINES); workspace-file.mts re-exports the exported types.

export type Role = 'root' | 'standalone';
export interface InvalidEntry { key: string; value: unknown; entry?: true }
export interface WorkspaceRecord
{
    parent: string | null;
    role: Role | null;
    above: string | null;
    children: string[];
    ignoredChildren: string[];
    includedChildren: string[];
    includeAsked: string[];
    keptFor: Record<string, string[]>;
    ignore: Record<string, string[]>;
    parentNone: boolean;
}
export interface WorkspaceView
{
    parent: string | null;
    parentNone: boolean;
    role: string | null;
    above: string | null;
    children: string[];
    ignoredChildren: string[];
    includedChildren: string[];
    includeAsked: string[];
    keptFor: Record<string, string[]>;
    ignores: { category: string; name: string }[];
}
export type LegacyEntry =
    | { kind: 'blank' }
    | { kind: 'comment'; line: string }
    | { kind: 'parent-none'; line: string }
    | { kind: 'parent'; value: string; line: string }
    | { kind: 'role'; value: Role; line: string }
    | { kind: 'above'; value: string; line: string }
    | { kind: 'child'; value: string; line: string }
    | { kind: 'ignore'; category: string; name: string; line: string }
    | { kind: 'unknown'; line: string };
export interface ObjectRead { record: WorkspaceRecord; unknown: Record<string, unknown>; invalid: InvalidEntry[]; problems: string[]; plural: boolean }
export interface RecordRead { state: 'ok' | 'garbage' | 'absent'; source: 'json' | 'both' | 'legacy' | null; file: string; singular: boolean; record: WorkspaceRecord; unknown: Record<string, unknown>; invalid: InvalidEntry[]; problems: string[]; text: string | null }
export type TextRead = { text: string; missing?: undefined; error?: undefined } | { missing: true; text?: undefined; error?: undefined } | { error: true; text?: undefined; missing?: undefined };
export type RecordLike = Omit<WorkspaceRecord, 'keptFor' | 'role'> & { keptFor: Record<string, unknown>; role: string | null };
export type ChildListKey = 'children' | 'ignoredChildren' | 'includedChildren' | 'includeAsked';
