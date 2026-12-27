// guard-fresh-session-start-types.mts - the types of guard-fresh-session-start-command.mts and its parts.
/** The data-root layout module, absent on an older copy route. */
export type Layout = typeof import('./layout.mts');
export type Fresh = typeof import('./fresh-session.mts');
export type WriteResult = import('./mode-settings.mts').WriteResult;
export type PlanEdit = { old_string?: string | undefined, new_string?: string | undefined, replace_all?: boolean | undefined };
export type ToolInput = PlanEdit & { command?: string | undefined, file_path?: string | undefined, content?: string | undefined, edits?: (PlanEdit | null)[] | undefined, skill?: string | undefined, name?: string | undefined, args?: string | undefined, subagent_type?: string | undefined, prompt?: string | undefined };
/** What the harness sends this hook on stdin. */
export type Payload = {
  session_id?: string,
  agent_id?: string,
  permission_mode?: unknown,
  hook_event_name?: string,
  tool_name?: string,
  tool_input?: ToolInput | null,
  tool_use_id?: string,
  cwd?: string,
  transcript_path?: string,
  prompt?: string,
  prompt_id?: string,
  command_name?: string,
  command_args?: string,
  trigger?: string,
  source?: string,
  model?: string,
  to_model?: string,
};
export type Prelude = typeof import('./hook-prelude.mts');
export type ModeFlags = ReturnType<Prelude['modeFlags']>;
export type ApprovalStamp = NonNullable<ReturnType<Prelude['approvalStamp']>>;
/** The newest question the user answered, and the usage of the reply that asked it. */
export type AnsweredAsk = { id: string, at: number, usage: Usage | null, input: unknown };
/** One block of a transcript row's message. */
export type ContentBlock = { type?: string, name?: string, id?: string, input?: unknown, text?: unknown, tool_use_id?: string };
/** One open run the compact pointer names. */
export type PointerRow = { name: string | undefined, slash: boolean, body: string | undefined, chars?: number, after?: number };
/** An open orchestration run found in the transcript. */
export type Flow = { name: string, route: string, at?: number, chain?: Flow[], body?: string | null, after?: number, chars?: number, reread?: boolean };
/** A flat plan's tick: the edit's own file. */
export type TickFlat = { file: string, dir?: undefined, rel?: undefined, taskId?: undefined };
/** A folder plan's tick: the plan-status call's plan. */
export type TickFolder = { file: string, dir: string, rel: string, taskId: string };
/** A shell call of the plan writer script, its plan resolved. */
export type PlanCall = { verb: string, task: string | null, dir: string, md: string, rel: string };
/** The one-shot hold file. */
export type Hold = { at?: string, size?: number, route?: string, via?: string, ask?: string, plan?: string, dir?: string, rel?: string, task?: string, taskId?: string, resume?: string, payback?: number, denied?: number, ctx?: number, gapMs?: number, gapH?: number };
export type Usage = import('./fresh-session-types.mts').Usage;
