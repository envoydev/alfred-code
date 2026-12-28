// history-types.mts - the shapes of the history engine and of its hook, history-session-command.mts. Nothing here runs.
// Part of the history engine, copied beside history-command.mts (HOOK_ENGINES).

export interface Ruling { ts: string; question: string; answer: string }
export interface Stamp { name: string; ageMin: number }
// One turn of a chat: the words the person typed and the turn's last reply, masked and cut (history-turns.mts).
// `queued`: the prompt was typed while a turn ran, so it is a part of that turn.
export interface Turn { ts: string; asked: string; said: string; queued?: boolean }
// A session's record as upsert writes it; a record an older release wrote, or a test wrote by hand, holds fewer fields.
export interface HistoryEntry
{
  session: string;
  branch: string;
  startedAt?: string;
  startSha?: string;
  headSha?: string;
  offset?: number;
  rulings?: Ruling[];
  turns?: Turn[];
  // The transcript the turns came from, for `find` to tell the turn under way.
  transcript?: string;
  plan?: string | null;
  commits?: string[];
  dirty?: { count: number; files: string[] };
  stamps?: Stamp[];
  blocks?: Record<string, number>;
  updatedAt?: string;
}
export type Tracked = HistoryEntry & { rulings: Ruling[] };
// The members of a transcript row the engine reads.
export interface ToolBlock { type?: string; name?: string; input?: { file_path?: unknown; command?: unknown } }
export interface TranscriptRow { timestamp?: string; cwd?: string; isSidechain?: unknown; toolUseResult?: { answers?: unknown }; message?: { content?: unknown } }
export interface StopPayload { session_id?: unknown; transcript_path?: unknown; cwd?: unknown }
export interface StartItem { text: string; states?: string[]; level?: number; entry?: number; rank?: number | undefined }
// The bytes a pass read: their rows, and where the next pass starts.
export interface NewRows { rows: (TranscriptRow | null)[]; next: number }
// What the block says of an entry's plan: whether it is shown, and the forms of its state, fullest first.
export interface PlanShown { shown: boolean; states: string[] }

// A wired hook row as wiringRows takes it, and its three fields read out.
export interface RowFields { file?: unknown; matcher?: unknown; args?: unknown }
export type WiringRow = string | RowFields;
export interface RowParts { name: string; matcher: unknown; args: string }
export interface SessionPayload { hook_event_name?: string; cwd?: string; agent_id?: unknown; session_id?: unknown; transcript_path?: unknown }
// What the history half hands the hook: the record, for the status file's branch, and a session start's block.
export interface HistoryResult { entry: Tracked | null; block: string }
