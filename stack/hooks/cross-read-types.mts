// The shapes the read half of guard-cross-project-write.js works on: a command as the shell reader gives it, a named path, and what
// the guard hands in. A part of cross-read.mts.
// `src` is the whole text the word stands in, from `s` to `e`.
export interface ShellWord { raw: string; s: number; e?: number; src?: string }
interface ShellRedirect { op: string; at?: number; target: ShellWord }
// What the write reader names in a command: each target and where it stands, where its git writes and unread scripts are, and
// where a script it hands to a shell moves that shell.
export interface StepWrites { targets: ReadonlyArray<{ at: number; path: string }>; git: readonly number[]; unread: readonly number[]; moves: readonly number[] }
interface ShellCandidateWord { name: string; at: number; chain: readonly string[] }
export interface ShellCommand { redirs: readonly ShellRedirect[]; cands: readonly ShellCandidateWord[]; words: readonly ShellWord[]; end?: number | undefined }
export interface ArgEntry { word: ShellWord; text: string; search: boolean }
export interface PathCandidate { text: string; index: number; search: boolean; scanned: boolean; moves?: boolean }
export interface FlagSpec { pattern: RegExp; file: RegExp | null; none: RegExp | null; values: Set<string>; attached?: boolean }
export interface ReadHit { tool: string | undefined; path: string; search: boolean }
export interface ScanUnit { cmds: readonly ShellCommand[]; expandVars: (text: string, at: number) => string; anchorAt: (at: number) => string | undefined; texts?: readonly { text: string; index: number }[]; writes?: StepWrites }
export interface ReadEnv {
  dequote: (raw: string) => string;
  isVar: (word: string) => boolean;
  platform: string;
  tool?: string | undefined;
  root: string;
  cwd: string;
  resolve: (word: string, base: string) => string;
  exists: (path: string) => boolean;
  isDir?: (path: string) => boolean;
  writable?: (path: string) => boolean;
  runsText?: (path: string) => boolean;
  key: (path: string) => string;
  inZone: (path: string) => boolean;
  searchZone: (path: string) => boolean;
}
export interface ReadTextOptions { boundary: string; homes: readonly (string | null | undefined)[]; seat?: boolean | undefined; platform: string }
export interface CarryingUnit<Entry> { carried?: readonly Entry[] | undefined; key?: string | undefined }
export type Dequote = (raw: string) => string;
