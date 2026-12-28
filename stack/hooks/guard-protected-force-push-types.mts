// guard-protected-force-push-types.mts - the types of guard-protected-force-push-command.mts and its parts.
export type GitOptions = import('child_process').ExecFileSyncOptionsWithStringEncoding;
export type GitCall = { at: number, argv: string[], sub: string, config: string[], dirs: unknown[], gh?: boolean, xargs?: boolean, via?: string | null };
/** Where HEAD stands while the switches before a push are replayed. */
export type Cursor = { kind: string, unsure?: boolean, name?: string | undefined };
/** The branch HEAD names, and whether a switch nobody could read may have moved it. */
export type HeadState = { name: string | null | undefined, unsure: boolean };
/** What a switch moves HEAD to; `verify` - a branch only if git knows one of that name. */
export type SwitchTarget = { branch?: string | undefined, detached?: boolean, prev?: boolean, verify?: boolean };
/** A command as the shared reader read it (shell-writes.mts gitText). */
export interface GitRead
{
  failed?: string;
  parsed?: { command?: string, cmds?: Array<{ words: Array<{ raw: string, s: number }> }> } | null;
  calls: GitCall[];
  orderOf: (a: number, b: number) => number;
  callDir: (call: { at: number, dirs: unknown[] }) => string;
  vars: { eventOf: (name: string, at: number) => { bound?: boolean, at: number, raw?: unknown } | null, literalOf: (name: string, at: number) => string | null };
}
/** What the judge asks the checkouts on disk; the answers git gives are asked once per directory and name in a run. */
export interface RepoReads
{
  currentBranch: (cwd: string) => string | null;
  previousBranch: (cwd: string) => string | null;
  /** Whether the word names a branch git would check out, a remote-tracking one included. */
  namesBranch: (cwd: string, name: string) => boolean;
  remoteDefault: (cwd: string, remote?: string) => string | null | undefined;
  /** The nearest folder holding `.git`, else the folder itself. */
  checkoutOf: (dir: string) => string;
}
/** The readers of shell-writes.mts this guard uses. */
export interface ShellWrites
{
  gitText: (command: string, cwd: string) => GitRead;
  commandWords: (unused: null, parsed: unknown) => Array<{ name: string, argv: string[] }>;
}
export type Payload = { cwd?: string, session_id?: unknown, agent_id?: unknown, tool_use_id?: unknown, hook_event_name?: string, tool_name?: string, tool_input?: { command?: unknown } };
