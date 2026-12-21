// The agent-folder pass's shapes: a folder's facts in, a verdict out, and the seam its git calls go through.
import type { ACTION } from './constants.mts';

export type Action = (typeof ACTION)[keyof typeof ACTION];

// One variant per action. A key an action does not carry is `?: never`, so a reader of the union can still name it.
export type Verdict =
    | { action: typeof ACTION.keep; text?: never; line?: never; entry?: never; dir?: never }
    | { action: typeof ACTION.write; text: string; line?: never; entry?: never; dir?: never }
    | { action: typeof ACTION.remove; dir: boolean; text?: never; line?: never; entry?: never }
    | { action: typeof ACTION.tell; line: string; entry: string; text?: never; dir?: never };

// `cursor`: Cursor is one of the project's agents (ALFRED_CODE_AGENTS); absent reads true, so `.cursor` is written as before.
export interface FolderState { folder: string; scope?: string | undefined; versioning?: string | null | undefined; cursor?: boolean | undefined }
export interface FolderFacts extends FolderState { have?: string | null; tracked?: boolean; inRepo?: boolean; told?: string[]; created?: string[] }

type Log = (line: string) => void;
// The two git calls the pass makes take this much of a runtime; the installer's runtime module is one.
export interface Runtime
{
    spawnCommand: (command: string, args: readonly string[], options: { cwd: string; encoding: 'utf8'; stdio: ('ignore' | 'pipe')[] }) => { status: number | null; stdout: string };
}
export interface ApplyContext { projectRoot: string; claudeDir: string; scope: string; log: Log; rt: Runtime; told?: string[]; created?: string[] }
// `cursorDirLater`: the Cursor rule pass removes `.cursor` itself (it still holds the stack's `.mdc` copies here), so the remove branch leaves the folder and says nothing.
export interface ApplyOptions { versioning: string | null; second?: boolean; skip?: Record<string, string | null>; cursor?: boolean; cursorDirLater?: boolean }
export interface ApplyResult { toldTracked: string[]; createdDirs: string[]; failed: string[]; failedWant: Record<string, string | null> }
export interface TextWrite { folder: string; dir: string; file: string; have: string | null; text: string; log: Log }
export interface TextRemove { folder: string; file: string; have: string | null; cursor?: boolean | undefined; log: Log }
export type FileRead = { ok: true; text: string | null } | { ok: false; reason: string };
