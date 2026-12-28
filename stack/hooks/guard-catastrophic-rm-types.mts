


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
// What a git that gives no answer means to the caller: a timed-out read ends the call there, any other failure returns.
export type Refuse = (error: unknown) => void;
// A word that names a path: its text, and how it is written in the command. `raw` null: git printed it.
export type PathWord = { text: string, raw: string | null };
// What hands a git call more words: the word it puts them in place of, whether it adds them at the end, whether they are surely files, and the
// names, null where nobody can read them.
export type Carrier = { hole: string | null, adds: boolean, files: boolean, names: PathWord[] | null };
export type Consent = typeof import('./discard-consent.mts');
export type GitCall = import('./shell-writes.mts').GitCall;
export type GitRead = Omit<import('./shell-writes.mts').GitText, 'callDir'> & { callDir: (call: GitCall) => string };
