// types.mts - the shapes of the layer-table gate (setup-plugin/hooks/guard-layer-table-command.mts): the payload, a transcript row and its blocks, a walk step, a decision table, a void.
// Types only: nothing here runs, so the entry loads no code from this file.
interface Question
{
  question?: unknown;
  header?: unknown;
  options?: { label?: unknown }[] | undefined;
}
export interface ToolInput
{
  command?: unknown;
  questions?: Question[] | undefined;
}
export interface ToolResponse
{
  is_error?: boolean;
  stdout?: unknown;
  stderr?: unknown;
  interrupted?: unknown;
  backgroundTaskId?: unknown;
  answers?: Record<string, unknown>;
  annotations?: unknown;
}
// `tool_name` and `transcript_path` are read only after the gate's command has left on a payload without them.
export interface Payload
{
  tool_name: string;
  hook_event_name?: string;
  tool_input?: ToolInput;
  tool_response?: ToolResponse;
  transcript_path: string;
  session_id?: string;
  tool_use_id?: unknown;
  cwd?: string;
}
// One block of a transcript row's content. `id` and `tool_use_id` are always present on a tool_use and a tool_result block.
export interface Block
{
  type?: string;
  text?: string;
  name?: string;
  id: string;
  tool_use_id: string;
  input?: ToolInput;
  content?: unknown;
  is_error?: boolean;
  typed?: false | undefined;
}
type Content = string | Block[] | undefined;
export interface Row
{
  type?: string;
  isCompactSummary?: boolean;
  isMeta?: boolean;
  message?: { content?: Content };
  toolUseID?: string;
  attachment?: { toolUseID?: string; blockingError?: unknown };
  blockingError?: unknown;
  toolUseResult?: { answers?: Record<string, unknown> } | string;
}
// A walk step: a tool_use block, or a typed reply where the user typed one.
interface TypedReply
{
  typed: true;
  name?: undefined;
  id?: undefined;
  input?: undefined;
}
export type Use = Block | TypedReply;
export interface TableSpec
{
  name: string;
  proof: { test: (text: string) => boolean } | null;
  to?: RegExp;
  from?: RegExp;
  layerAsks?: boolean;
  askProof?: RegExp;
  // an audit, or the reconcile table made from one: validate's judgment question rests on its rows
  audit?: boolean;
}
export interface Printed
{
  printed: string;
  branch?: undefined;
  tableId?: undefined;
  shown?: undefined;
  lead?: undefined;
  line?: undefined;
}
export interface Voided
{
  printed?: undefined;
  branch: string;
  tableId?: string;
  shown?: string;
  lead?: string;
  line: string;
}
export interface Walk
{
  walk: string | undefined;
  compacted: boolean;
  uses: Use[];
  results: Record<string, string>;
  failed: Record<string, boolean>;
}
export interface Verdict
{
  decision: string;
  hookSpecificOutput: { permissionDecisionReason: string } & Record<string, unknown>;
}
interface AskOptions
{
  guard: string;
  cls: string;
  route: string;
  env?: NodeJS.ProcessEnv | undefined;
}
export interface Prelude
{
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => unknown;
  standDown: (hook: string, env: NodeJS.ProcessEnv, argv: string[], options: { setUp: boolean }) => boolean;
  neverSetUp: () => boolean;
  cursorStandDown: (input: Payload, file: string) => boolean;
  verdictFields: () => Record<string, unknown>;
  guardMode: (input: Payload, env: NodeJS.ProcessEnv, cls: string) => string;
  blockExitCode: (input: Payload, decision: string) => number;
  askOrBlock: (input: Payload, reason: string, options: AskOptions) => string;
  harnessPrompt: (prompt: string) => boolean;
  askTimedOut: (response: string) => boolean;
  partOff: (hook: string, part: string, env: NodeJS.ProcessEnv) => boolean;
  sweepStale: (dir: string, prefix: string) => void;
  canAsk: (input: Payload) => boolean;
  blockVerdict: (input: Payload, reason: string, options: AskOptions) => Verdict;
}
