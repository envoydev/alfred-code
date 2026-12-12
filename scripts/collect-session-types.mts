// The shapes of the collector's options, plan and receipt.
import { STORES } from './collect-stores.mts';

export type Fsx = typeof import('node:fs');
export type Row = (typeof STORES)[number];
export type Found = ReturnType<Row['find']>;
export type Item = Found['items'][number];
type StoreCtx = Parameters<Row['find']>[0];
export interface Options
{
    transcript: string;
    out: string;
    project: string | null;
    dataRoot: string | null;
    tmp: string[] | null;
    text: string;
    allowTracked: boolean;
    moveToolUsage: boolean;
}
export interface Deps
{
    env?: Record<string, string | undefined>;
    fs?: Fsx;
    now?: number;
    platform?: string;
    tmpdir?: string;
}
export interface Receipt
{
    collector: number;
    session: string;
    collectedAt: string;
    transcript: string;
    project: string;
    configDir: string;
    dataRoot: string;
    docsRoot: string;
    tmp: string[];
    text: string;
    gate: string;
    window: { from: string | null; to: string };
    stores: ReceiptRow[];
}
export type Context = StoreCtx & { dataRootValue: string; platform: string; window: { from: string | null; to: string }; opts: Options };
export interface Scan { rows: number; firstTs: string | null; lastTs: string | null; cwd: string | null; written: Set<string> }
export interface ToolUse { type?: unknown; name?: unknown; input?: { file_path?: unknown; notebook_path?: unknown } }
export interface TranscriptLine { timestamp?: unknown; cwd?: unknown; message?: { content?: unknown } }
interface Skipped { status: string; file: string; why: string }
interface DirOp { dir: string }
interface LedgerOp { dest: string; to: string; from: string; size: number; ledger: true; seed: string; move: boolean }
interface CopyOp { dest: string; to: string; from: string; size: number; ledger?: undefined; buf?: undefined; body?: undefined }
interface BufOp { dest: string; to: string; buf: Buffer; body?: undefined; ledger?: undefined }
interface BodyOp { dest: string; to: string; body: string; buf?: undefined; ledger?: undefined }
export type FileOp = LedgerOp | CopyOp | BufOp | BodyOp
export type Op = DirOp | FileOp
export interface Moved { status: string; why: string; rows?: number | undefined }
export interface Acc { files: number; bytes: number; tos: string[]; skipped: Skipped[]; ops: Op[]; ledger?: Moved }
export interface Planned { row: Row; found: Found; acc: Acc; withheld: boolean }
export interface ReceiptRow { id: string; status?: string | undefined; files?: number; bytes?: number; rows?: number | undefined; to?: string; why?: string | undefined; [key: string]: unknown }
