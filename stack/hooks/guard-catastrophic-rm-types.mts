


export type Env = NodeJS.ProcessEnv;
export type Harm = { why: string, advice: string };
export type Payload = { tool_name?: string | undefined, tool_input?: { command?: unknown } | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined, session_id?: string | undefined, transcript_path?: string | undefined };
type TreePlan = { kind: 'tree', paths: string[], target: string | undefined, side?: '--ours' | '--theirs' | undefined };
type CleanPlan = { kind: 'clean', dry: string[], paths: string[] };
type StashPlan = { kind: 'stash', all?: boolean, ref?: string };
export type Plan = TreePlan | CleanPlan | StashPlan;
export type Loss = { kind: string, rows: string[], named?: boolean | undefined, cwd?: string | undefined };
export type Group = { kind: string, rows: string[], named: boolean };
export type GitEntry = { name: string, value?: string | undefined };
export type GitSpec = { short: string, value: string[], flags: string[] };
export type GitRun = (argv: string[]) => string;
export type GitSafe = (argv: string[], opts?: import('child_process').ExecFileSyncOptions) => [string, string[], import('child_process').ExecFileSyncOptions];
export type Consent = typeof import('./discard-consent.mts');
export type GitCall = import('./shell-writes.mts').GitCall;
export type GitRead = Omit<import('./shell-writes.mts').GitText, 'callDir'> & { callDir: (call: GitCall) => string };
