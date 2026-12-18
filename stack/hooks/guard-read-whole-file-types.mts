// guard-read-whole-file-types.mts - the shapes of guard-read-whole-file-command.mts: the payload it reads, the spans and files it judges and the shell-writes.mts pieces it names.
// Types only; nothing here runs.
export type ToolInput = { command?: unknown, file_path?: string, offset?: number, limit?: number | null, pages?: unknown };
export type Payload = { tool_name?: string, cwd?: string, session_id?: string, agent_id?: string | null, agent_type?: unknown, hook_event_name?: string, tool_use_id?: string, tool_input?: ToolInput };
export type Heredoc = import('./shell-writes.mts').Heredoc;
export type ShellWrites = typeof import('./shell-writes.mts');
export interface Span
{
  (lc: number): number;
  range?: (lc: number) => [number, number];
}
export type SpanFile = { f: string, printed: (lc: number) => number, range?: ((lc: number) => [number, number]) | undefined };
export type CdMatch = import('./shell-writes.mts').Cd;
