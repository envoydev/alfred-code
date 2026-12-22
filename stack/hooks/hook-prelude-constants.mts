// The prelude's shared values: its types, the protective-guard set, the plugin name and the small helpers more than one part reads.
// A part of hook-prelude.mts - read the header there; nothing here reads the environment, a file or the clock at load.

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
    extra: boolean; flagOnly: boolean; old: string[]; level: string | null; rounds: string | null; end: string | null; stall: string | null; floor: boolean | null; window: string | null }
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
export interface SnapshotLimits { files: number; bytes: number; total: number; kept: number; prefix: string }
export interface SnapshotOptions { env?: Env | undefined; now?: number | undefined; toolUseId?: string | null | undefined; targets?: readonly string[] | null | undefined; limits?: SnapshotLimits | undefined }
export interface SnapshotWhere { dir: string; prefix: string }
export interface Review { ts?: unknown; id?: unknown; files: Record<string, string> }
export interface SweepOptions { now?: number | undefined; maxAgeMs?: number | undefined; everyMs?: number | undefined; project?: string | undefined; suffix?: string | undefined }
// What the dispatchers and guards leave on the process: the block verdict, and the acts a dispatcher lists once per call.
export const hookGlobal = globalThis as unknown as { PARK_ONCE?: unknown; BLOCK_VERDICT?: BlockRecord | undefined };
export interface ApprovalStamp { file: string; first: string; session: string; skill: string; live: boolean; mtimeMs: number }
export interface Manifest { name?: unknown; hooks?: Record<string, Array<{ matcher?: unknown; hooks?: Array<{ command?: unknown; args?: unknown } | null> } | null>> | null; plugins?: Array<Manifest | null> }
export const CORE_PLUGIN = 'alfred-code';
// R86: what these stop cannot be undone, so GATE 4 never stands them down - each reads neverSetUp()
// itself and skips its block row there instead. The desktop exec gate that joined them (final review IM2) left in
// complexity stage 1 (B12): 0 fires in 442 sessions, and the stack ships no desktop server since 2.10.1. The web-command guard
// joined them (2026-12-11): a command that runs a download, the clipboard or encoded text as code cannot be undone, and a
// guard a minimal profile or a repo never set up dropped would leave that open exactly where nothing else is installed.
export const PROTECTIVE = new Set<string>(['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'guard-web-command']);
// The grader's skill names, the shipped one first: a copy, a typed stack or a run under the old name acts until 4.0.0.
export const SCORING_SKILLS = Object.freeze(['mode-output-scoring', 'mode-output-scorer']);   // legacy name, until 4.0.0
export const MODE_LIKE_RE = /^--(?:mode-[a-z][a-z0-9-]*|auto-mode|score-(?:on|off))$/;
// What follows `on` or `off` in the scoring command (R7): an optional level (digits), then an optional end - `level` with an
// optional stall, `round` or `rounds` with a number, or a bare number (rounds). The caller judges each range; null is no
// reading, which makes the line `extra` and switches nothing.
export interface ScoringTail { level: string | null; rounds: string | null; end: string | null; stall: string | null; floor: boolean }
export const WALK_TAIL_BYTES = 2 * 1024 * 1024;
export const isPlainObject = (value: unknown): value is Payload => value !== null && typeof value === 'object' && !Array.isArray(value);
// A read that failed because the file is not there - the one failure a strict presence read still counts as absent.
export const fileMissing = (error: unknown): boolean => isPlainObject(error) && (error as { code?: unknown }).code === 'ENOENT';
// A session id as a file or folder name: a separator, a space or any other character outside [\w.-] becomes `_`, and a
// whole `.` or `..` is `_`, so no id names a path outside the scoring's folder (R31).
export function safeSession(id: unknown): string
{
    const s = String(id === undefined || id === null ? '' : id).replace(/[^\w.-]/g, '_');
    return /^\.*$/.test(s) ? '_' : s;
}
// What gitSafe sets on the options it is given: the lock switch in the env, and no console window.
export interface GitSafeOptions { env: NodeJS.ProcessEnv; windowsHide: true }
