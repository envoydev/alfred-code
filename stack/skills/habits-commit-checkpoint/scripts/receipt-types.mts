// receipt-types.mts - the shapes the parts of receipt-command.mts share: a call's flags, the places it reads and what git says of the act.

export type Gate = 'commit' | 'push';
// The flags of a call: the named ones the code reads, and any other `--name value` the parser keeps under its name.
export interface Args
{
    _: string[];
    paths: string[];
    all?: boolean;
    tree?: boolean;
    'dry-run'?: boolean;
    verified?: string;
    probe?: string;
    format?: string;
    findings?: string;
    security?: string;
    carried?: string;
    authorized?: string;
    answered?: string;
    waived?: string;
    scope?: string;
    [flag: string]: string | boolean | string[] | undefined;
}
// Where a call reads and writes: the repo top, the project root, and the folders the guard measures against.
export interface Ctx
{
    top: string;
    root: string;
    docsAbs: string;
    approvalsAbs: string;
    sessionsAbs: string;
    ownPrefixes: string[];
    git: (args: string[]) => string;
}
export interface Counts
{
    blocker: number;
    material: number;
}
// What the review ran against: HEAD, or the empty tree and the branch the first commit lands on (null once there is a commit).
export interface ReviewedHead
{
    id: string;
    unbornBranch: string | null;
}
export interface Outgoing
{
    files: string[];
    commits: number;
}
