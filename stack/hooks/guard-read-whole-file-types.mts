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
/** a literal span of one file, as the range cap logs it */
export type CapSpan = { f: string, range: (lc: number) => [number, number] };
/** what a segment's filter stages let through; `consumer` where a program reads the output */
export type PipeSpan = { printed: (lc: number) => number, consumer: boolean };
/** one shell command as its judging steps read it: as sent, its heredoc bodies and comments blanked, its quoted text filled, its same-command assignments, and the groups redirected into a file */
export type ShellView = { raw: string, command: string, filled: string, assigns: Map<string, string>, intoFile: Array<[number, number, string]> };
