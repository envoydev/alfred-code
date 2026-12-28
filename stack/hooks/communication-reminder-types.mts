// communication-reminder-types.mts - the types of communication-reminder-command.mts and of its parts: the hook's payload, the transcript rows and the prelude members it reads.
// A part of communication-reminder-command.mts: types only, erased at load.
// The members of the payload the hook gets on stdin that this file reads; it is parsed JSON, so each may be absent.
interface ToolResponse { answers?: Record<string, unknown> | null; afkTimeoutMs?: unknown }
interface AskOption { label?: unknown }
interface AskQuestion { question?: unknown; options?: AskOption[] | null; multiSelect?: unknown }
export interface HookPayload
{
  hook_event_name?: string;
  tool_name?: string;
  tool_use_id?: string;
  session_id?: string;
  agent_id?: string;
  cwd?: string;
  transcript_path?: string;
  prompt?: string;
  tool_input?: { questions?: AskQuestion[] } | null;
  tool_response?: ToolResponse | string | null;
  [key: string]: unknown;
}
type PreludeModule = typeof import('./hook-prelude.mts');
// What modeFlags (hook-prelude.mts) returns for a typed line, and the scoring state it reads.
export type ModeFlags = ReturnType<PreludeModule['modeFlags']>;
export type ScoringState = ReturnType<PreludeModule['scoringState']>;
// The state of this prompt's scoring: the loader's state, plus the typed switch's flag and the text it gave.
export interface ScoringView extends ScoringState { flag: string | null; said?: string; saved?: string }
export type Layout = Pick<typeof import('./layout.mts'), 'statsPath'>;
export interface ModesText { context: string; message: string; line: string; autoRun?: boolean; scoring?: ScoringView | null }
export type Fresh = Pick<typeof import('./fresh-session.mts'), 'use' | 'autoCompactWindow'>;
export type AgentCap = Pick<typeof import('./agent-cap.mts'), 'startLine' | 'openRegistry' | 'clearDenied'>;
export type AskedCalls = Pick<typeof import('./asked-calls.mts'), 'refusalNote' | 'refusedCalls'>;
export type ModeSettings = Pick<typeof import('./mode-settings.mts'), 'writeModes' | 'WHY' | 'said' | 'autoRunInherited' | 'fromTag'>;
// The members of hook-prelude.mts this file reads. All but envOf, standDown and cursorStandDown are feature-detected or
// read only once the prelude has the scoring state, since a copy older than this hook may lack them.
export type Prelude = Pick<PreludeModule, 'envOf' | 'standDown' | 'cursorStandDown'>
  & Partial<Pick<PreludeModule, 'harnessPrompt' | 'scoringState' | 'askTimeoutMarker' | 'askTimedOut'>>;
export type ModesPrelude = Prelude & Pick<PreludeModule, 'scoringState' | 'SCORING_PHRASES' | 'scoringNotedFile' | 'scoringHeldFile' | 'sweepStale'
  | 'sweepScoringFolders' | 'autoRunRefusal' | 'approvalStamp' | 'modeFlags' | 'stackNamed' | 'hookDisabled'>
  & Partial<Pick<PreludeModule, 'autoRunFor' | 'pluginWalkNow' | 'compactCause' | 'guardLevel' | 'presenceOf'>>;
// What the command file hands the modes (communication-reminder-switches.mts): the prelude, the project and its ledger.
export interface ModesHost { prelude: ModesPrelude; root: string; ledgerRow: (row: Record<string, unknown>) => void }
export interface ContentBlock { type?: string; text?: string }
export interface TranscriptRow { type?: string; isMeta?: boolean; isCompactSummary?: boolean; message?: { id?: string; content?: string | ContentBlock[] } }
export interface Turn { role: 'assistant' | 'user'; len: number; text?: string; interrupt?: boolean }
