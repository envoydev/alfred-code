// guard-stop-contract-types.mts - the module-level and per-function types of guard-stop-contract-command.mts.
// A part of it: the command file imports these as types, so nothing here runs.
export type Env = NodeJS.ProcessEnv;
export type Prelude = typeof import('./hook-prelude.mts');
export type Fresh = typeof import('./fresh-session.mts');
export type ModeFlagsView = Partial<ReturnType<Prelude['modeFlags']>> & { request: string };
export type ToolInput = { command?: unknown, file_path?: unknown, [key: string]: unknown };
export type Payload = {
  session_id?: string,
  cwd?: string,
  transcript_path?: string,
  agent_id?: string,
  agent_type?: string,
  agent_transcript_path?: string,
  hook_event_name?: string,
  tool_name?: string,
  tool_input?: ToolInput | null,
  tool_use_id?: string,
  stop_hook_active?: boolean,
  last_assistant_message?: unknown,
  background_tasks?: unknown,
  [key: string]: unknown,
};
/** one block of a transcript row's content or of a tool call: the members this hook reads, each checked where it is used */
export type Block = { type?: unknown, name?: unknown, id?: unknown, input?: ToolInput, tool_use_id?: unknown, is_error?: unknown, content?: unknown, text?: unknown };
/** a background launch still live at the end of the transcript read (readLaunches) */
export type Launch = { ids: Set<string>, monitor: boolean, name: string, input: ToolInput, at: number };
export type LaunchScan = { live: Launch[], truncated: boolean | undefined, inherited: boolean };
/** one transcript row: the members this hook reads, each checked where it is used */
export type Row = { type?: string, subtype?: string, uuid?: string, timestamp?: string, isCompactSummary?: boolean, isSidechain?: boolean, isMeta?: boolean, content?: unknown, operation?: string,
  attachment?: { type?: string, prompt?: unknown, origin?: { kind?: unknown } | null } | null, message?: { id?: string, role?: string, model?: string, content?: unknown, usage?: unknown } | null, toolUseResult?: unknown, [key: string]: unknown };
export type ShellWrites = typeof import('./shell-writes.mts');
export type ScoringState = ReturnType<Prelude['scoringState']>;
/** what a model reply counts against the context window */
export type Usage = { cache_read_input_tokens?: number, cache_creation_input_tokens?: number, input_tokens?: number };
/** a model reply read from the transcript: its message blocks merged, and the usage of its last piece */
export type AssistantRow = MessageRow & { message: { content: Block[] }, contextUsage?: Usage | null };
export type Subject = { noun: string | null, at: number, pointer?: boolean };
/** the first credential shape a transcript shows in a user row or a tool result (credentialScan) */
export type Exposure = { at: number, key: string, id: string | null };
export type ScanInto = { user: Exposure | null, any: number, block: number, answer: number };
export type ScanState = ScanInto & { v: number, path: string, ino: number, scanned: number, tail: string, lines: number, whole: boolean, parsed: boolean, seen: boolean };
/** a transcript row that carries a message (turnWork and execLineMissed keep only those) */
export type MessageRow = Row & { message: NonNullable<Row['message']> };
/** an approval ask over nothing shown: what it asks over (approvalOverNothingShown, waitForOwnMessage) */
export type BlindVerdict = { noun: string | null; shown: number; pointer: boolean };
export type ParkedState = { acts: boolean, unnamed: Array<Record<string, unknown>> };
export type ShellStep = { index: number, run: string, file?: undefined, make?: undefined, del?: undefined, mkdir?: undefined }
  | { index: number, run?: undefined, file: string, make: boolean, del: boolean, mkdir: boolean };
/** one source edit of the turn (turnWork) */
export type Edit = { at: number, rel: string, file: string, make?: boolean | undefined, del?: boolean | undefined, mkdir?: boolean | undefined };
/** the last run of the turn: where it stood among the turn's calls, and what it was */
export type Run = { at: number, kind: string };
export type StrategyFacts = { noStrategyLogged?: unknown, editFiles?: unknown, strategyAt: number, firstEditAt: number, approvedReadAt: number };
export type AskOption = { label?: unknown, description?: unknown };
/** why an auto-run ask is not answered: the reason text, the route (park: the act waits for the user; decide: the run takes the pick itself), and a note the deny adds after the park text */
export type Why = { text?: string, route?: 'park' | 'decide' | 'hold', note?: string };
/** an AskUserQuestion payload as the hook reads it: each question and option checked where it is used */
export type AskQ = { question?: unknown, header?: unknown, options?: Array<AskOption | null>, multiSelect?: unknown };
/** what the solve-task flow reader keeps for a transcript (flowState): each field is a time (a byte offset) or a flag */
export type FlowFacts = { flow: boolean, completed: number | null, typedAfter: boolean, typedAfterAt: number, typedAt: number, flowAt: number, cross: boolean, askAt: number,
  completedPlan: string | null, planAfter: boolean, editAfterAt: number, editAfterFile: string | null, postCloseLogged: number | null,
  firstEditAt: number, editFiles: string[], strategyAt: number, noStrategyLogged: boolean, approvedReadAt: number, verifyPlanAt: number,
  sizeSaid: { size: string, at: number } | null, sizeFloor: { size: string, at: number } | null, sizeRaisedAt: number, bugSaid: { yes: boolean, at: number } | null,
  reproPlanAt: number, standardAt: number, planAt: number, editAt: number, autoCmd: boolean, stepAt: number, rejectAt: number, lastAskId: string,
  planWriteAt: number, agentAt: number, completeCall: string, closedPlans: string[], planTouched: string, endTrack: Record<string, unknown>,
  flowEndedAt: number, flowEndPrev: number };
export type CycleSize = { size: string, from: string };
