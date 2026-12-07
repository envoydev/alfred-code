// The shapes of the replay: the tally it prints, what it hands the guard's judges and reads back, a transcript's tool
// calls and the command line's options.
import type { GIT_KIND, QUERY_GROUP } from './constants.mts';

type GitKind = (typeof GIT_KIND)[keyof typeof GIT_KIND];
export type QueryGroup = (typeof QUERY_GROUP)[keyof typeof QUERY_GROUP];
export interface Tally
{
  transcripts: number;
  reads: number;
  asks: Record<string, number>;
  queries: Record<QueryGroup, number>;
  denies: number;
  judgedWithRepo: number;
  judgedShapeOnly: number;
  unjudged: number;
  noText: number;
  unreadable: number;
}
export interface Outcome { state: string; denied?: boolean }
export interface Facts { base: string; ext: string; bytes: number; tracked: boolean; head: string | undefined }
export interface Verdict { branch: string }
export interface QueryPlan { paths: string[]; names: string[] }
export interface RepoFound { paths: string[]; names: string[]; state: string }
export interface Findings { any: boolean; paths: string[]; names: string[]; codeLines: number }
export interface Samples { deny: string[]; ask: string[] }
export interface GitResult { kind: GitKind; stdout: string }
export interface ToolItem { id?: unknown; name: string; input?: Record<string, unknown> }
export interface TranscriptRow { cwd?: unknown; message?: { content?: unknown } }
export interface ToolUses { cwd: string; items: ToolItem[] }
export interface RunOptions { root?: string | undefined; samplesFile?: string | undefined; sampleLimit?: number | undefined }
