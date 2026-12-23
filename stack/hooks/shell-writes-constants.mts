// shell-writes-constants.mts - the types of shell-writes.mts, the shell route, the Git Bash mount path and the drive anchor.
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import type { SpawnSyncReturns } from 'node:child_process';
import type { Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { scanBudget } from './hook-prelude.mts';
import type { Tok } from './shell-writes-walk.mts';
import type { Cand } from './shell-writes-words.mts';

export type Span = [number, number];
export interface Heredoc { index: number; delim: string; strip: boolean; quoted: boolean; openEnd: number; lineStart: number; lineEnd: number; bodyStart: number; bodyEnd: number; end: number }
export interface Pending { index: number; delim: string; strip: boolean; quoted: boolean; openEnd: number }
export interface Sub { open: number; close: number; kind: string }
export interface LexResult { spans: Span[]; comments: Span[]; docs: Heredoc[]; regions: Map<number, number>; subs: Sub[]; allSubs: Span[]; unsure: number; doubt: number; doubtWhy: string; close: string }
export interface LexSnap { at: number; spans: number; comments: number; docs: number; subs: number; allSubs: number; unsure: number; doubt: number; doubtWhy: string; pending: Pending[]; escaped: number; opClose: number; depth: number; subDepth: number; btDepth: number }
export interface LexFrame { kind: string; open: number; q: string | null; ansi: boolean; start: number; parens: number; cases: number; snap: LexSnap | null; lim: number; sframe: LexFrame | null; end: number | undefined; cased0: number; semi?: boolean }
export interface LexMemo { text: string | null; out: LexResult | null }
export interface Redir { op: string; at: number; target: Tok | null }
export interface PFrame { kind: string; open: number; close: number | undefined; parent: PFrame | null; cmdFrom: number; cmdTo: number | undefined }
export interface Elem { from: number; to: number; cmds: Cmd[] }
export interface Cmd { words: Tok[]; redirs: Redir[]; frame: PFrame | null; stage: number; elem: Elem | null; cands: Cand[]; index: number; end: number | undefined; long?: boolean }
export interface PatternState { cmd: Cmd | null; from: number; cmdFrom: number; seen: boolean; paren?: boolean }
export interface Ctx { cmd: Cmd | null; from: number; cmds: Cmd[]; frame: PFrame | null; stage: number; kwOnly: boolean; pattern: PatternState | null; cases: number; caseAt: { cmd: Cmd; at: number } | null }
export interface StackEntry { frame: PFrame; ctx: Ctx; wStart: number; redir: Redir | null; region: number[] }
// `until`: where the function body holding the assignment ends - past it the value is only a possible one.
export interface AssignEvent { at: number; kind: string; name: string; value: string; raw?: string; prefix?: boolean; bound?: undefined; until?: number }
// A function's body in the command text, [from, to), and the names it is defined as.
// `outer`: the body around it; `named`: itself or the nearest one around it that has a name.
export interface Body { from: number; to: number; names: string[]; outer?: Body | undefined; named?: Body | undefined; ran?: boolean }
// A second reading of a command, by name (parseShell): it may only add to the first.
export type Reading = 'headers' | 'bodies';
export interface Cd { 0?: string | undefined; 1?: string | undefined; index: number; end: number | undefined; pushd?: boolean | undefined; popd?: boolean | undefined }
export interface Parsed { command: string; spans: Span[]; inQuotes: (i: number) => boolean; cmds: Cmd[]; elems: Elem[]; frames: PFrame[]; tooDeep: boolean; assigns: Map<string, string>; assignEvents: AssignEvent[]; cds: Cd[]; bodies?: Body[]; bodyAt?: ((at: number) => Body | undefined) | undefined; bodyEnd?: (at: number) => number | undefined }
export interface WrapperFlags { value: string; long?: RegExp; operands?: number; assigns?: boolean; split?: string }
export interface Pushed { dir: string | null; rest: Pushed | null }
export interface AnchorFrame { end: number; cwd: string | null; pushed: Pushed | null; rest: AnchorFrame | null }
export interface AnchorState { cwd: string | null; pushed: Pushed | null; frames: AnchorFrame | null }
export type NormFn = (target: string) => string;
export interface Anchor { (index: number): string | null; tooLong: number }
export interface WriteTarget { raw: string; index: number; what: string; verb: string; argv?: string[]; unknown?: boolean; covers?: boolean; unread?: string }
export interface WritesOpts { landing?: boolean | undefined; finds?: boolean | undefined; nest?: number | undefined }
// The targets one simple command hands a scan that asks for `finds`, and all of its commands together: past either the
// rest is unread and judged as that, so the guard's time stays bounded (a `find` multiplies its start points by its `{}`
// targets). The total is two commands' worth, so a write after one capped command is still judged.
export const MAX_TARGETS = 5000;
export const MAX_ALL_TARGETS = 2 * MAX_TARGETS;
export const TOO_MANY_TARGETS = `more than ${MAX_TARGETS} write targets`;
// A `find` under `-L`, `-H` or `-follow` that deletes or edits: read whole, and asked about.
export const FOLLOWS_AND_WRITES = 'a find that follows links and deletes or edits can walk out of the folder it names';
export interface PsRow { out: string[]; values: string[]; at: number; before: string[]; what: string; extracts?: boolean }
export interface GitCall { at: number; cmd: Cmd; cand: Cand; end: number | undefined; stop: number; sub: string | null; subAt: number; subRaw: string; subEnd: number; opaque: boolean; argv: string[]; args: Tok[]; dirs: string[]; config: string[]; configEnv: string[]; gitDir: string | null; workTree: string | null; via: string | null; xargs: boolean }
export interface FlagValue { value: string | undefined; skip: number }
export interface TarPlan { mode: string; archive: string | null; dirs: string[]; strip: number; renamed: boolean; absolute: boolean }
export interface UnzipPlan { archive: string | null; dir: string | null; junk: boolean; extracts: boolean }
export interface CopyPlan { sources: string[]; dest: string | null | undefined; intoDir: boolean; fileDest: boolean; recursive: boolean; parents: boolean; symbolic: boolean }
export interface CommandWord { at: number; name: string; argv: string[]; via: string | null; chain: readonly string[]; cmd: Cmd; cand: Cand }
export interface RuntimeScript { body: string; index: number; runtime: string; shellExpands: boolean | undefined; argv?: string[] }
export type Budget = ReturnType<typeof scanBudget>;
export interface Unread { at: number; why: string; path: string | null; force?: boolean }
export interface ScriptText { text: string; unread?: undefined; why?: undefined; path?: undefined }
export interface UnreadFile { unread: true; path: string; why: string; text?: undefined }
export type ScriptRead = ScriptText | UnreadFile;
export interface Run { budget: Budget; unread: Unread[]; listing: Map<string, Set<string> | null>; stats: Map<string, Stats | null>; files: Map<string, ScriptRead | null>; aliasTables: Map<string, AliasTable>; spawns: number; packages: Map<string, PackageInfo | null>; makefiles: Map<string, MakefileInfo | null>; real: Map<string, string>; aliasAdded: number }
export interface RunOpts { budget?: Budget | undefined }
export interface EscapeRead { text: string; len: number; stop?: boolean }
export interface PrintRead { text: string; odd: boolean }
export interface PackageRead { dir: string; file: string; scripts: Record<string, unknown>; name?: unknown; workspaces?: string[] | { packages?: string[] }; unread?: undefined; why?: undefined }
export interface PackageUnread { dir: string; file: string; unread: true; why: string; scripts?: undefined; name?: undefined; workspaces?: undefined }
export type PackageInfo = PackageRead | PackageUnread;
export interface MakeRule { prereqs: string[]; recipe: string[] }
export interface MakefileRead { rules: Map<string, MakeRule>; vars: Map<string, string>; first: string | null; includesUnread: boolean; dir: string; path: string; unread?: undefined; why?: undefined }
export interface MakefileUnread { unread: true; path: string; why: string }
export type MakefileInfo = MakefileRead | MakefileUnread;
export interface ScriptCwd { text: string; cwd: string }
export interface ScanOpts { run?: Run | undefined; cwd?: string | null | undefined; files?: boolean | undefined; aliases?: boolean | undefined; landing?: boolean | undefined; finds?: boolean | undefined; depth?: number | undefined; path?: string | null | undefined; budget?: Budget | undefined; home?: string | undefined; project?: string | null | undefined; reading?: Reading | undefined }
export interface RunnerLine { text: string; mapped: boolean; bound?: boolean; at?: number; end?: number }
export interface SensitiveRun { text: string; cwd: string | null }
export interface SensitiveRuns extends Array<SensitiveRun> { unread?: boolean }
export interface BlockMaps { byOpen: Map<number, PFrame>; byClose: Map<number, PFrame>; endAt: Map<number, Cmd>; opener: Map<Cmd, Cmd> }
export interface LoopHead { close: number; list: Tok[]; nameAt: number }
export interface Carried { text: string; at: number; end: number; mapped: boolean; cwd?: string | null | undefined; path?: string | undefined; sourced?: boolean | undefined; atExit?: boolean | undefined; bound?: boolean | undefined; runner?: boolean | undefined }
export interface CarriedList extends Array<Carried> { unread?: Unread[] }
export interface Fetched { text: string; cwd?: string | null | undefined; path?: string | undefined }
export type PosArgs = { unknown: true; git: boolean; list?: undefined } | { list: string[]; unknown?: undefined; git?: undefined }
export interface SetEntry { at: number; end: number; frame: PFrame | null; words: Tok[]; args: PosArgs | null; i?: number }
export interface NameUnknown { unknown: true; git: boolean; unset?: boolean | undefined; v?: undefined; els?: undefined }
export interface NameKnown { unknown?: undefined; git?: undefined; unset?: undefined; v: string; els?: string[] | undefined }
export type NameValue = NameUnknown | NameKnown
export type ElementsRead = { unknown: true; git: boolean; els?: undefined } | { els: string[]; unknown?: undefined; git?: undefined }
export type Expanded = { unknown: true; git: boolean; fields?: undefined } | { fields: string[]; plain: boolean; bound: boolean; unknown?: undefined; git?: undefined }
export type ExpPart = { many: string[]; text?: undefined; split?: undefined } | { text: string; split?: boolean | undefined; many?: undefined }
export interface PutOpts { many?: string[] | null | undefined; reread?: boolean | undefined }
export interface VarRegion { from: number; to: number; cwd: string | null | undefined }
export interface VarOpts { home?: string | undefined; cwd?: string | null | undefined; project?: string | null | undefined; regions?: VarRegion[] | undefined }
export type Pwd = (at: number) => string | null
export interface ShellVars { expand(word: unknown, at: number): string; valueOf(name: string, at: number): string | null; literalOf(name: string, at: number): string | null; eventOf(name: string, at: number): AssignEvent | { bound: true; at?: undefined; raw?: undefined; value?: undefined } | null; pwdAt: Pwd }
export interface PrintSpec { values: string; needs?: string[]; none?: string[]; bounded?: string[]; digits?: boolean; levels?: boolean }
export interface AliasErr { error: string; map?: undefined; run?: undefined; top?: undefined }
export interface AliasOk { error?: undefined; map: Map<string, string>; run: (argv: string[]) => SpawnSyncReturns<string>; top?: string | null | undefined }
export type AliasTable = AliasErr | AliasOk
export interface AliasPass { text: string; reps: [number, number, number][]; unread: number }
export interface GitRegion { from: number; to: number; cwd: string; trail: number[] }
export interface GitText { command: string; parsed: Parsed | null; calls: GitCall[]; regions: GitRegion[]; unreadAt: number; callDir: (call: GitCall) => string | null; literalAt: (name: string, at: number) => string | null; vars: ShellVars | null; orderOf: (a: number, b: number) => number; failed?: string; others?: { parsed: Parsed; vars: ShellVars }[] }
export interface ScannedScript { at: number; path: string | null; cmds: Cmd[]; expandVars: (t: string, at?: number) => string; cds: Cd[]; carried: ScannedScript[]; runtimes: RuntimeScript[] }
export interface ShellScan { command: string; quoted: Span[]; inQuotes: (i: number) => boolean; expandVars: (t: string, at?: number) => string; cds: Cd[]; targets: WriteTarget[]; gitWrites: number[]; aliasUnreadAt: number; unread: Unread[]; cmds?: Cmd[]; carried?: ScannedScript[]; runtimes?: RuntimeScript[]; second?: Reading[] }

// THE SHELL ROUTE - every tool whose payload carries a shell `tool_input.command`. The PowerShell tool is the
// same route under a second name (122 PowerShell calls measured in a 115-session corpus with no gate on any,
// 2026-09-12), and Monitor runs its `command` in the background under Bash's own permission rules
// (code.claude.com/docs/en/tools-reference, 'Monitor tool'; a `ws` watch carries no command and passes). One
// list, required by every shell guard (and matched by the manifest's shell rows and shell-guards.js MATCHER),
// so the next command-running tool is one line here instead of five inline copies.
export const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
export const isShellTool = (name: unknown): boolean => SHELL_TOOLS.includes(String(name || ''));

// A GIT BASH MOUNT PATH. Git Bash / MSYS spell a Windows path in POSIX mount form (`/c/Users/...`,
// `/cygdrive/c/...`), which node on win32 resolves against the CURRENT drive - the falsehood that made the
// cross-project guard block a session cleaning its own temp scratch. Every guard that resolves a path off a
// command line translates it here, before any resolution; off Windows the spelling is a real POSIX path and is
// never touched. The one home (2.1.5 M8): it was inlined in five guards, pinned as a shared rule on the premise
// that no hook had a shared module. `platform` is for the tests.
export const MOUNT_RE = /^(?:\/cygdrive)?\/([A-Za-z])(?=\/|$)/;
export const nativePath = (p: unknown, platform: string = process.platform): string => (platform === 'win32'
  ? String(p).replace(MOUNT_RE, (m, d) => `${d.toUpperCase()}:\\`)
  : String(p));
// A path ROOTED WITHOUT A DRIVE (`/`, `\x`) on Windows: node resolves it on the hook process's own cwd drive, which
// need not be the project's - the runner checks out on D: beside a C: temp, so `rm -rf /` from a C: project read as D:\
// and missed the C: plugins tree it takes (3.7.1, the windows-2025 job). Every such path in a run lands on ONE drive, the
// anchor's, so a target and an allowance spelled alike (`/dev/null` against `/dev`) still meet. Anything else resolves
// as before. `P` and `platform` are for the tests.
const DRIVELESS_ROOT = /^[\\/](?![\\/])/;
export const resolveOn = (p: unknown, anchor: string | null | undefined, P: typeof path = path, platform: string = process.platform): string => {
  const n = nativePath(p, platform);
  return platform === 'win32' && anchor && DRIVELESS_ROOT.test(n) ? P.resolve(anchor, n) : P.resolve(n);
};
// os.homedir() THROWS on Windows when USERPROFILE is set but empty (uv_os_homedir ENOENT), and a hook calling it at
// load crashed with exit 1 - failing open (2.1.7, the windows-2025 job). HOME answers then: Git Bash expands `~` from it.
export const homeDir = () => { try { return os.homedir() || process.env.HOME || ''; } catch { return nativePath(process.env.HOME || ''); } };

export const present = (value: string | null | undefined): value is string => Boolean(value);
