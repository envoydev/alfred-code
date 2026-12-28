// types.mts - the shapes the project data root's readers and movers answer in.
// A part of ../data-root.mts, which re-exports what a caller reads. What the folder is for: see its head.
export type DataRootInfo = { root: string, sources: string[], refused: { raw: string, file: string, why: string }[], candidates: { root: string, from: string }[] };
export type DotenvPair = { key: string, value: string, line: string };
export type CheckedPath = { ok: true, value: string, why?: undefined } | { ok: false, why: string, value?: undefined };
// git's answer for a path, as gitIgnores gives it; a test hands in its own.
export type IgnoreCheck = (projectDir: string, rel: string) => boolean | null;
export type MoveResult = { state: 'absent' | 'conflict' | 'moved' | 'failed', why?: string };
export type StoreState = 'written' | 'present' | 'exposed' | 'blocked';
export type AdoptResult = { state: 'absent' | 'moved' | 'empty' | 'clash' | 'exposed' | 'blocked' | 'failed', from?: string, to?: string, keys?: string[], added?: string[], repointed?: number, why?: string };
export type RenameResult = { root: string, state: 'renamed' | 'both' | 'exposed' | 'blocked' | 'none' | 'failed', why?: string };
export type PendingMove = { cls: string, from: string, to: string };
