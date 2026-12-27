// The prelude's shapes. Nothing here runs.
// A part of hook-prelude.mts.

export type Env = NodeJS.ProcessEnv;
// A hook payload as Claude Code sends it: the members these helpers read, each checked where it is used.
export interface Payload { session_id?: unknown; cwd?: unknown; transcript_path?: unknown; agent_id?: unknown; cursor_version?: unknown; hook_event_name?: unknown; tool_name?: unknown;
    tool_input?: ToolInput | null | undefined; permission_mode?: unknown; stop_hook_active?: unknown; tool_use_id?: unknown; [key: string]: unknown }
// One transcript row, or a tool response: the members these helpers read, each checked where it is used.
export interface Row { type?: unknown; subtype?: unknown; isMeta?: unknown; isCompactSummary?: unknown; isSidechain?: unknown; sessionId?: unknown; timestamp?: unknown; content?: unknown;
    message?: { content?: unknown; role?: unknown } | null | undefined; toolUseResult?: unknown; permissionDecision?: { source?: unknown } | null | undefined; [key: string]: unknown }
export interface Blockable { write?: unknown; _handle?: { setBlocking?: ((blocking: boolean) => void) | undefined } | null | undefined }
export interface Wired { event: string; matcher: string; command: string }
export interface PluginRow { event: string; matcher: string }
export interface Call { event?: unknown; tool?: unknown; session?: unknown }
export interface ModeFlags { commands: string[]; family: boolean; run: string[]; request: string; autoRun: string | null; scoring: string | null; compact: string | null; guardLevel: string | null; mode: string | null;
    extra: boolean; flagOnly: boolean; old: string[]; level: string | null; rounds: string | null; end: string | null; stall: string | null; floor: boolean | null; window: string | null; presence: 'present' | 'away' | null }
export interface Stamp { file: string; text: string; first: string; session: string; mtimeMs: number }
export interface FlowTrack { closed?: boolean; slash?: boolean }
export interface ToolInput { file_path?: unknown; path?: unknown; command?: unknown; [key: string]: unknown }
export interface LinkToken { token: string; key: string; host: string; seconds: number; kind: string }
export interface BlockOptions { env?: Env | undefined; guard?: string | undefined; cls?: unknown; route?: unknown; updatedInput?: unknown; forceDeny?: boolean | undefined }
export interface BlockRecord { decision?: unknown; reason?: unknown; cls?: unknown; route?: unknown; run?: unknown }
// The PreToolUse answer a block writes: an ask carries the model's text and any input change, a deny neither.
export interface BlockOutput { hookEventName: 'PreToolUse'; permissionDecision: 'ask' | 'deny'; permissionDecisionReason: string; additionalContext?: string; updatedInput?: Payload }
export interface Verdict { decision: string; said: string; hookSpecificOutput: BlockOutput }
export interface ToolResult { found: boolean; isError?: boolean; text?: string }
export interface ScoringState { usable: boolean; on: boolean; level: number; rounds: number; end: 'rounds' | 'level'; stall: number; floor?: boolean; outputs: string[]; ignored: string[]; source: string; copy: string | null }
export interface ScanBudget { limits: { bytes: number; depth: number; gitJudged: number }; take(n: unknown): boolean; over(): boolean; deep(depth: number): boolean; judge(): boolean; readonly why: string; readonly bytes: number }
interface SnapshotLimits { files: number; bytes: number; total: number; kept: number; prefix: string }
export interface SnapshotOptions { env?: Env | undefined; now?: number | undefined; toolUseId?: string | null | undefined; targets?: readonly string[] | null | undefined; limits?: SnapshotLimits | undefined }
export interface SnapshotWhere { dir: string; prefix: string }
export interface Review { ts?: unknown; id?: unknown; files: Record<string, string> }
export interface SweepOptions { now?: number | undefined; maxAgeMs?: number | undefined; everyMs?: number | undefined; project?: string | undefined; suffix?: string | undefined }
export interface ApprovalStamp { file: string; first: string; session: string; skill: string; live: boolean; mtimeMs: number }
export interface Manifest { name?: unknown; hooks?: Record<string, Array<{ matcher?: unknown; hooks?: Array<{ command?: unknown; args?: unknown } | null> } | null>> | null; plugins?: Array<Manifest | null> }
// What follows `on` or `off` in the scoring command (R7): an optional level (digits), then an optional end - `level` with an
// optional stall, `round` or `rounds` with a number, or a bare number (rounds). The caller judges each range; null is no
// reading, which makes the line `extra` and switches nothing.
export interface ScoringTail { level: string | null; rounds: string | null; end: string | null; stall: string | null; floor: boolean }
// What gitSafe sets on the options it is given: the lock switch in the env, and no console window.
export interface GitSafeOptions { env: NodeJS.ProcessEnv; windowsHide: true }
