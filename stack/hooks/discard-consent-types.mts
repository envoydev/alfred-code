// discard-consent-types.mts - the shapes of the discard with no prompt (discard-consent.mts): a transcript row and its blocks, a loss, and the rm guard's request.
// Types only: nothing here runs, so no hook loads this file.
export type DiscardKind = 'stash' | 'tree';
export interface LossGroup { kind: string; rows: string[] }
interface EditPart { old_string?: string; new_string?: string }
interface ToolInput { file_path?: string; old_string?: string; new_string?: string; content?: string; edits?: EditPart[]; command?: string; run_in_background?: boolean }
interface ContentBlock { type?: string; text?: string; id?: string; name?: string; input?: ToolInput; tool_use_id?: string; is_error?: boolean }
export interface TranscriptRow
{
  type?: string;
  operation?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  attachment?: { type?: string };
  message?: { content?: string | ContentBlock[] };
  toolUseResult?: { type?: string };
  cwd?: string;
  timestamp?: string;
}
export interface Exchange { prompt: string | null; said: string }
interface DiffSource { diff: string; top: string }
export type IsHarness = (text: string) => boolean;
export type DiffOf = (loss: LossGroup, row: string) => DiffSource | null;
export interface DiscardRequest
{
  transcriptPath: string | null | undefined;
  groups: LossGroup[];
  losses: LossGroup[];
  diffOf: DiffOf;
  isHarness?: IsHarness;
  single?: boolean;
  seat?: boolean;
  callId?: string | null;
}
