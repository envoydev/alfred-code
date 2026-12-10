// preferences-types.mts - the shapes preferences-command.mts and its parts share: a doc, an entry, a Check:, a hit and a reach row.
export interface Doc
{
    area: string;
    file: string;
    prefix: string;
    pushed?: boolean;
}
export interface PresentDoc extends Doc
{
    abs: string;
    text: string;
}
export interface Section
{
    heading: string;
    id: string | null;
    title: string;
    idLine: string | null;
    locked: string | null;
    fields: Record<string, string>;
}
export interface Check
{
    regex: string;
    include: string[];
    exclude: string[];
}
export interface Entry
{
    id: string | null;
    title: string;
    rule: string;
    scope: string[];
    why: string;
    except: string[];
    check: Check | null;
}
export interface ScopePart
{
    glob: string;
    test: (target: string) => boolean;
}
export interface FileRef
{
    rel: string;
    abs: string;
}
export interface Hit
{
    id: string | null;
    file: string;
    line: number;
    text: string;
}
export interface ReadDir
{
    dir: string;
    skip: Set<string>;
}
export interface Layout
{
    ancestorPrefsDirs?: unknown;
}
export interface ReachRow
{
    doc: PresentDoc;
    id: string;
    scope: string;
    reached: string[] | null;
    outside: string[];
}
export interface SeedEntry
{
    title: string;
    fields: Record<string, string>;
}
