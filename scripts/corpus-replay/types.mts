export interface RouteBase { hook: string; deny: boolean; always?: boolean; probe?: string; needsTranscript?: boolean; noShell?: boolean }
export interface ToolRoute extends RouteBase { event: 'PreToolUse'; tools: string[]; pattern?: string }
export type LifecycleEvent = 'SubagentStart' | 'SubagentStop' | 'Stop' | 'UserPromptExpansion' | 'PreCompact' | 'PostModelSwitch'
  | 'UserPromptSubmit' | 'PostToolUse' | 'PostToolUseFailure';
export interface LifecycleRoute extends RouteBase { event: LifecycleEvent; tools?: undefined; pattern?: undefined }
export type Route = ToolRoute | LifecycleRoute;
export type Payload = Record<string, unknown>;
export interface Prefix { file: string; upto: number }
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
