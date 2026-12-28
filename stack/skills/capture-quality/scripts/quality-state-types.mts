// quality-state-types.mts - the shapes the parts of quality-state-command.mts share: a quality doc, its stamp, a git answer and a call.

export interface Part
{
    readonly name: string;
    readonly file: string;
    readonly label: string;
}
export interface Stamp
{
    branch: string;
    sha: string;
    dirty: boolean;
}
interface GitResult
{
    status: number | null;
    out: string;
}
export type Git = (args: string[]) => GitResult;
export interface Options
{
    // The value after --root: undefined with no such flag, null where the flag names nothing.
    root: string | null | undefined;
    without: string[];
}
// What git says about a stamp, each read made only when the lines before it leave the verdict open.
export interface StampReads
{
    hasGit: boolean;
    isApartInside: boolean;
    isAncestor: (sha: string) => boolean;
    // null where git failed
    commitsSince: (sha: string) => number | null;
    isTreeDirty: () => boolean | null;
}
