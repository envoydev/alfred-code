// THE SHAPES OF WHAT THE RUN MADE AND WHAT THE USER SAID - shared by run-made.mts and its readers. Types only; nothing here
// runs.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import type { TranscriptRow } from './discard-consent-types.mts';

// One call's time: its own row's, and its result row's; `place` is where the call's row stands in the file.
export interface Span { from: number; to: number; place: number }
// One Write or Edit of a file and when it was called; `tool` '' is a call whose outcome is not known.
export interface Op { tool: string; input: Input; created: boolean; original: unknown; from: number; place: number }
export interface Made { trees: Map<string, Span>; created: Set<string>; wrote: Map<string, Span>; ops: Map<string, Op[]> }
export interface Input { command?: string; file_path?: string; content?: unknown; old_string?: unknown; new_string?: unknown; replace_all?: unknown; edits?: unknown; run_in_background?: boolean }

export interface TreeLoss { kind: string; rows: string[]; cwd?: string | undefined }
export interface Lost { file: string; tracked: boolean }
export type GitIn = (cwd: string) => (argv: string[]) => string;

// `place` is where the row's line starts in the file: what came after what, whatever the clocks say.
export type ReadRow = TranscriptRow & {
    place?: number; content?: unknown; uuid?: string; parentUuid?: string | null; logicalParentUuid?: string | null; subtype?: string;
    compactMetadata?: { preservedSegment?: { headUuid?: unknown; tailUuid?: unknown } | null } | null;
};
// `broken`: a chain with a row gone, or a row the caller could not read. `calls` are the call rows that could bear on
// files of these names, each with its result row, in file order: a call that names a worktree or one of the files.
export interface Scan { broken: boolean; calls: (names: string[]) => TranscriptRow[] }

// The id of each row read, with its parent's.
export type Chain = Map<string, string | null>;

export interface GuardPayload { tool_name?: unknown; tool_input?: unknown; transcript_path?: unknown; cwd?: unknown; agent_id?: unknown; session_id?: unknown; permission_mode?: unknown; tool_use_id?: unknown }
// When the newest message that is no bare go-ahead was written and where its row stands (a write is judged by it), and
// the same for the newest of any kind (a discard is); whether a refusal or a stop holds everything; and the call rows
// that could bear on files of these names.
export interface Run { lastAt: number; lastPlace: number; seenAt: number; seenPlace: number; held: boolean; rows: (names: string[]) => TranscriptRow[] }
// What the rows read so far said; `standing` never ends, `stopped` ends with the next go-ahead or request.
export interface SaidSoFar { lastAt: number; lastPlace: number; seenAt: number; seenPlace: number; standing: boolean; stopped: boolean }
// A message of a person's, or one that could be. Null holds for the session (a declined prompt, an ask with no answer).
export type Said = string | null;
export interface Block { type?: string; text?: string; is_error?: boolean; content?: unknown }
export type AnyRow = ReadRow & {
    origin?: { kind?: string } | null; toolDenialKind?: string;
    attachment?: { type?: string; origin?: { kind?: string } | null; prompt?: unknown };
    toolUseResult?: { answers?: unknown; annotations?: unknown };
};

// What one message does: `releases` ends an earlier stop.
export interface Heard { standing: boolean; stop: boolean; goAhead: boolean; releases: boolean }
