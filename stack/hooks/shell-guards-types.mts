// shell-guards-types.mts - the shapes of shell-guards-command.mts and its parts: a guard's result, a verdict, the payload and the hook output a guard prints.
// Types only; nothing here runs.

export interface Verdict { decision: string; cls?: string | undefined; route: string }
export interface GuardResult { guard: string; code: number; stdout: string; stderr: string; missing?: boolean; swallowed?: boolean; error?: unknown; verdict?: Verdict | null; after?: boolean }
// `quoting`: the block of a bare pattern, and what it says instead where another result refuses the call too.
// `unreadable`: the command is too long for the guards to read in the hook's time, so no guard runs and `results` refuses it.
export interface OwnChecks { stdin: Buffer; results: GuardResult[]; quoting?: { alone: GuardResult; beside: GuardResult }; unreadable?: boolean }
export interface Payload { tool_name?: string; tool_input?: Record<string, unknown> | null; cwd?: string; session_id?: string; hook_event_name?: string; agent_id?: string; agent_type?: string; tool_use_id?: string; permission_mode?: string; cursor_version?: string; [key: string]: unknown }
export interface WiringRow { file?: unknown; matcher?: unknown; args?: unknown }
export interface LedgerFields { hook?: string; mode?: string; kind?: string; reason?: string; agent?: string | null; tool_use_id?: string | null; detail?: Record<string, unknown> }
export interface SeatWrite { what: string; matched: string }
export type ShellWrites = typeof import('./shell-writes.mts');
export type GitRead = NonNullable<ReturnType<ShellWrites['gitText']>>;
export interface Word { name: string; argv: string[]; at: number }
export interface Hso { permissionDecision?: string | undefined; permissionDecisionReason?: string | undefined; additionalContext?: string | undefined; updatedInput?: Record<string, unknown> | undefined; hookEventName?: string | undefined }
export interface HookJson { hookSpecificOutput?: Hso; systemMessage?: string; decision?: string; reason?: string }
export interface Context { text: string; asked: boolean }
// One call under the dispatcher's own checks: what it carries, the readers and the answer they add to.
export interface OwnCall
{
    payload: Payload;
    tool: string;
    input: Record<string, unknown>;
    command: string;
    cwd: string;
    prelude: Prelude | null;
    sw: ShellWrites;
    out: OwnChecks;
    row: (fields: LedgerFields) => void;
}
// A command's text as the checks read it: comments and heredoc bodies blanked, the quoted spans, and its command words.
export interface ReadCommand { masked: string; spans: Array<[number, number]>; words: Word[] }
// One replacement in a command's text: from, to, and what stands there instead.
export type TextEdit = [number, number, string];
// What the guards' answers hold, before they are joined.
export interface Gathered
{
    blocks: Array<{ text: string; exit: boolean }>;
    // texts of an `after` result: a block that is read behind every other guard's reason, asks included
    last: string[];
    lastExits: boolean;
    contexts: Context[];
    notes: string[];
    inputs: Array<Record<string, unknown>>;
    asks: string[];
    decision: { value: string | undefined; reason: string | undefined; reasons: Array<string | undefined> } | null;
}
export interface Combined { code: number; stdout: string; stderr: string }
export interface VerdictRecord { decision?: string; cls?: string; route?: unknown }
export type Prelude = typeof import('./hook-prelude.mts');
