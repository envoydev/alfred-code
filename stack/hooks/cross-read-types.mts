// The shapes the read half of guard-cross-project-write.js works on: a command as the shell reader gives it, a named path, and what
// the guard hands in. A part of cross-read.mts.
export interface ShellWord { raw: string; s: number }
interface ShellRedirect { op: string; target: ShellWord }
interface ShellCandidateWord { name: string; at: number; chain: readonly string[] }
export interface ShellCommand { redirs: readonly ShellRedirect[]; cands: readonly ShellCandidateWord[]; words: readonly ShellWord[]; end?: number | undefined }
export interface ArgEntry { word: ShellWord; text: string; search: boolean }
export interface PathCandidate { text: string; index: number; search: boolean; scanned: boolean; moves?: boolean; itself?: boolean }
export interface FlagSpec { pattern: RegExp; file: RegExp | null; none: RegExp | null; values: Set<string>; attached?: boolean }
// `lands`: where a link on the way leads, set where that is what put the path outside.
export interface ReadHit { tool: string | undefined; path: string; search: boolean; lands?: string }
export interface ScanUnit { cmds: readonly ShellCommand[]; expandVars: (text: string, at: number) => string; anchorAt: (at: number) => string | undefined; texts?: readonly { text: string; index: number }[] }
export interface ReadEnv {
  dequote: (raw: string) => string;
  isVar: (word: string) => boolean;
  platform: string;
  tool?: string | undefined;
  root: string;
  cwd: string;
  // `logical`: the word is a `cd` operand, which the shell folds as text
  resolve: (word: string, base: string, logical: boolean) => string;
  exists: (path: string) => boolean;
  key: (path: string) => string;
  // `follow` false: the command acts on the link itself, so the path is judged as written
  inZone: (path: string, follow: boolean) => boolean;
  searchZone: (path: string, follow: boolean) => boolean;
  isLink: (path: string) => boolean;
  linkedOut: (path: string) => string | null;
}
export interface ReadTextOptions { boundary: string; homes: readonly (string | null | undefined)[]; seat?: boolean | undefined; platform: string }
export interface CarryingUnit<Entry> { carried?: readonly Entry[] | undefined; key?: string | undefined }
export type Dequote = (raw: string) => string;
