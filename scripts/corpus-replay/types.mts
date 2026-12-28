interface RouteBase { hook: string; deny: boolean; always?: boolean; probe?: string; needsTranscript?: boolean; noShell?: boolean }
interface ToolRoute extends RouteBase { event: 'PreToolUse'; tools: string[]; pattern?: string }
type LifecycleEvent = 'SubagentStart' | 'SubagentStop' | 'Stop' | 'UserPromptExpansion' | 'PreCompact' | 'PostModelSwitch'
  | 'UserPromptSubmit' | 'PostToolUse' | 'PostToolUseFailure';
interface LifecycleRoute extends RouteBase { event: LifecycleEvent; tools?: undefined; pattern?: undefined }
export type Route = ToolRoute | LifecycleRoute;
type Payload = Record<string, unknown>;
interface Prefix { file: string; upto: number }
export interface Job {
  key: string; route: string; hook: string; deny: boolean; always?: boolean | undefined; probe?: string | undefined;
  payload?: Payload; cwd: string; prefix?: Prefix | null;
}
export interface Block { type?: string; text?: string; name: string; input?: Payload }
export interface TranscriptRow { type?: string; cwd?: string; message?: { content?: string | (Block | null)[] } }
export interface Result { key: string; route: string; status: number | null; fired: boolean; error: string }
export interface Counts { rows: number; toolUse: number; stops: number; prompts: number; files: number; subagentStops: number }
export interface ReplayArgs {
  corpus: string; jobs: number; stops: number; limit: number;
  out?: string | undefined; hook?: string | undefined; extractOnly?: boolean;
}
export interface RouteStats { route: string; always: boolean; replayed: number; fired: number; errors: number; firedKeys: string[] }
// One transcript as extraction reads it: `agentType` is the seat a subagent's sibling .meta.json names, '' for a session.
export interface TranscriptSource { file: string; text: string; agentType: string }
// `commandMatcher`: the wired slash route's own matcher; null lets every typed command through.
export interface ExtractOptions { stops: number; commandMatcher: RegExp | null }
export interface Extraction { jobs: Map<string, Job>; counts: Counts }
export type ParsedArgs = { ok: true; args: ReplayArgs } | { ok: false; problem: string };
export interface LedgerRow { hook?: string; event?: string; tool?: string; mode?: string; kind?: string }
export interface RunReport { rows: RouteStats[]; replays: number; transcripts: number; field: Record<string, number>; date: string }
