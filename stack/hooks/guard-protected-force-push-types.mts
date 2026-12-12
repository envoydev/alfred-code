


export type GitOptions = import('child_process').ExecFileSyncOptionsWithStringEncoding;
export type GitCall = { at: number, argv: string[], sub: string, config: string[], dirs: unknown[], gh?: boolean };
export type Cursor = { kind: string, unsure?: boolean, name?: string | undefined };
export type HeadState = { name: string | null | undefined, unsure: boolean };
export type SwitchTarget = { branch?: string | undefined, detached?: boolean, prev?: boolean, verify?: boolean };
export interface GitRead
{
  failed?: string;
  parsed?: { cmds?: Array<{ words: Array<{ raw: string, s: number }> }> } | null;
  calls: GitCall[];
  orderOf: (a: number, b: number) => number;
  callDir: (call: { at: number, dirs: unknown[] }) => string;
  vars: { eventOf: (name: string, at: number) => { bound?: boolean, at: number, raw?: unknown } | null, literalOf: (name: string, at: number) => string | null };
}
export interface ShellWrites
{
  gitText: (command: string, cwd: string) => GitRead;
  commandWords: (unused: null, parsed: unknown) => Array<{ name: string, argv: string[] }>;
}
export type Payload = { cwd?: string, session_id?: unknown, agent_id?: unknown, tool_use_id?: unknown, hook_event_name?: string, tool_name?: string, tool_input?: { command?: unknown } };
