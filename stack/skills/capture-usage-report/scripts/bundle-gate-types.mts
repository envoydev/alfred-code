// bundle-gate-types.mts - the shapes the parts of bundle-gate-command.mts share: a call, a context reading and a row of the bundle list.

// One usage-report folder: `rel` names its project, `dir` holds the bundles.
export interface BundleFolder
{
    rel: string;
    dir: string;
}
export interface GateArgs
{
    bundles: BundleFolder[];
    done?: string | undefined;
    summary?: string | undefined;
    transcript?: string | undefined;
}
// What the live session says about its context: nothing (and why), a trigger that is off, or the context held against it.
export type ContextReading = { state: 'unread'; why: string } | { state: 'off' } | { state: 'read'; trigger: number; context: number; growth: number };
export interface BundleRow
{
    sid: string;
    date: string;
    open: boolean;
    rel: string;
    line: string;
}
// A bundle's report as read: `where` is its path from the SUMMARY's folder; `rel` is given only with --bundles.
export interface BundleReport
{
    sid: string;
    text: string;
    where: string;
    rel?: string | undefined;
}
