// guard-unapproved-dispatch-context.mts - the types of the dispatch guard: the payload, the modules it loads, a stamp, a refusal and the context of one call.
// A part of guard-unapproved-dispatch-command.mts: types only, erased when the code runs. main makes one object of type DispatchContext per call.

// The members of the payload this guard reads - type literals, so the payload records of hook-prelude.mts and
// agent-cap.mts take them.
export type ToolInput = { subagent_type?: unknown; prompt?: unknown; description?: unknown; to?: unknown; model?: unknown };
export type HookPayload = {
  tool_name?: string;
  tool_input?: ToolInput;
  cwd?: string;
  session_id?: string;
  hook_event_name?: string;
  agent_id?: string;
  agent_type?: unknown;
  tool_use_id?: string;
  transcript_path?: unknown;
  agent_transcript_path?: string;
};
// The modules this guard loads inside a try, typed as they are; a member an older copy may lack is tested before its call.
export type Prelude = typeof import('./hook-prelude.mts');
type ApprovalState = NonNullable<ReturnType<Prelude['approvalStamp']>>;
export type Layout = typeof import('./layout.mts');
export type PlanListing = ReturnType<Layout['planFiles']>[number];
export type AgentCap = typeof import('./agent-cap.mts');
export type CapGate = NonNullable<ReturnType<AgentCap['capGates']>>;
export type CapCount = ReturnType<AgentCap['count']> & { byName?: boolean };
export type CapProbe = ReturnType<AgentCap['probeWriter']>;
export interface Stamp { file: string; first: string; stale: boolean; state: ApprovalState | null | undefined }
export interface SpentWaiver { file: string; completed: string; folder?: boolean }
export type PlanRow = { folder: PlanListing; ms: number; size: number } | { file: string; ms: number; size: number; folder?: undefined };
export type BriefExtra = { prompt?: string };
/** The root approval stamp with what the session's own run says about it. */
export interface RootApproval {
  stamp: Stamp;
  /** The skill of the session's open run, '' where its marker names none, null where no run is open. */
  runSkill: string | null;
  /** The stamp is this session's auto-run and no run is open. */
  noRunMarker: boolean;
  /** The plan that spent a hand-written AUTO waiver. */
  autoSpent: SpentWaiver | null;
}
/** A refused call: the fields of its block row, the text and the route the model takes instead. */
export interface Refusal { detail: Record<string, unknown>; text: string; route: string }
/** What the exit of an agent-cap call still owes its registry (watchCapExit). */
export interface CapHold { release: (() => void) | null; keep: (() => boolean) | null; markDenied: (() => void) | null }

export type DispatchContext = {
  /** The sentence an Explore or Plan brief gets (briefExtra); its one home is the command file. */
  UNTRUSTED_CONTENT: string;
  unsetRepo: boolean;
  approvalStamp: Prelude['approvalStamp'] | null;
  runMarkerFile: Prelude['runMarkerFile'] | null;
  payload: HookPayload;
  agentCap: AgentCap | null;
  input: ToolInput;
  root: string;
  planStatusMod: typeof import('./plan-status-command.mts') | null | undefined;
  layout: Layout | null;
  ENTRY_FILE: string;
};
