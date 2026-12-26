// The Cursor rule files' shapes: one file's facts in, one verdict out.
import type { ACTION, FILE_KIND, MODE } from './constants.mts';

// Git's answer for one file: 'yes' (tracked), 'no' (not tracked, or no repository) or 'failed' (git did not answer clearly).
export type TrackedAnswer = 'yes' | 'no' | 'failed';

export type Mode = (typeof MODE)[keyof typeof MODE];

// `other`: a folder or special file at the name.
export type FileState =
    | { kind: typeof FILE_KIND.absent }
    | { kind: typeof FILE_KIND.link }
    | { kind: typeof FILE_KIND.other }
    | { kind: typeof FILE_KIND.unreadable }
    | { kind: typeof FILE_KIND.file; text: string };

// `want`: the `.mdc` text of a held rule, null when a pattern holds a comma or the text is over 64 KiB, undefined for a name no rule holds
// and for a name held, but the store read failed (the plan then keeps the file and its record).
// `tracked`: true when git tracks the file - at local scope in the picked column, at every scope in the two removal columns.
export interface Facts
{
    mode: Mode;
    state: FileState;
    recorded: string | undefined;
    held: boolean;
    want: string | null | undefined;
    tracked: boolean;
}

export type Verdict =
    | { action: typeof ACTION.none }
    | { action: typeof ACTION.write; text: string; fresh: boolean }
    | { action: typeof ACTION.keep }
    | { action: typeof ACTION.claim }
    | { action: typeof ACTION.remove; why: string }
    | { action: typeof ACTION.drop }
    | { action: typeof ACTION.tell; dropRecord: boolean }
    | { action: typeof ACTION.unread };

// The pass on disk: what it is given and what it hands back.
export interface SyncInput
{
    projectRoot: string;
    mode: typeof MODE.picked | typeof MODE.unpicked;
    // null: the held set could not be read.
    rules: { name: string; file: string }[] | null;
    // The store rules a workspace root holds only for its members: never written, but a byte-exact marked copy of one that an earlier run
    // left goes like a copy of a rule no longer held, and a file of the user's stays.
    memberOnly?: { name: string; file: string }[];
    // The stamp's `cursor-rules` record, name -> sha256.
    record: Record<string, string>;
    // The stamp's told-tracked and created-dirs, as the run holds them.
    told: string[];
    created: string[];
    // Git tracks the file at `rel`: local scope in the picked column, every scope in the unpicked one. `() => false` elsewhere.
    tracked: (rel: string) => TrackedAnswer;
    log: (line: string) => void;
}

export interface SyncResult
{
    record: Record<string, string>;
    told: string[];
    created: string[];
    written: string[];
    updated: string[];
    removed: string[];
    kept: string[];
    changed: boolean;
}

// The removal at uninstall and remove-nested: the stamp's record and created-dirs in, the folders left to the caller out.
// `excludes`: also take this project's `.git/info/exclude` lines for the files it removed: an uninstall at every scope, never remove-nested.
// `guard`: asked before each removal and each rmdir, with the absolute path; false keeps it.
export interface RemoveInput
{
    projectRoot: string;
    record: Record<string, string>;
    created: string[];
    scope: string;
    rt: Runtime;
    excludes: boolean;
    guard?: ((at: string) => boolean) | undefined;
    log: (line: string) => void;
}

// `failed`: an unlink or rmdir threw.
export interface RemoveResult { created: string[]; removed: string[]; failed: boolean }

// What one look at a path found: its lstat, null where nothing is there, or the reason it could not be looked at.
export type Look = { stats: import('node:fs').Stats | null } | { error: string };

// The state one pass carries: the folders' paths and whether they exist, and the answer of the first folder make.
export interface Pass
{
    input: SyncInput;
    out: SyncResult;
    realRoot: string;
    cursorAt: string;
    rulesAt: string;
    have: { cursor: boolean; rules: boolean };
    // undefined: not tried yet; null: the folders are there; a string: why they cannot be used ('' when the run already said so).
    folders: string | null | undefined;
}

// The git calls of the exclude lines take this much of a runtime; the installer's runtime module is one.
// `error`: why a command did not start (a missing git has `code` ENOENT).
export interface Runtime
{
    spawnCommand: (command: string, args: readonly string[], options: { cwd: string; encoding: 'utf8'; stdio: ('ignore' | 'pipe')[]; timeout?: number; env?: NodeJS.ProcessEnv }) => { status: number | null; stdout: string; stderr?: string | undefined; error?: Error | undefined };
}
