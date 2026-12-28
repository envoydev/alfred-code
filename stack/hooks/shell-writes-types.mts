// shell-writes-types.mts - the shapes of shell-writes.mts and its parts: the lexer's, the parse's, a scan run's and what each reader returns.
// Types only; nothing here runs.
import type { SpawnSyncReturns } from 'node:child_process';
import type { Stats } from 'node:fs';
import type { scanBudget } from './hook-prelude.mts';

export type Span = [number, number];
// One word of a parsed command: where it stands in `src`, its text as written (`raw`, cut on first use) and dequoted (`dq`).
export interface Tok { src: string; s: number; e: number; lex: LexResult | null; dq: string | undefined; _raw: string | undefined; readonly raw: string }
// One command word: its place `at` among the command's words, as written (`word`) and normalised (`name`), the wrapper before it (`via`), the
// tokens it reads (`args`) and those dequoted (`argv`), both made on first use.
export interface Cand { cmd: Cmd; at: number; word: string; name: string; via: string | null; chain: readonly string[]; _args: Tok[] | null; _argv: string[] | null; args: Tok[]; readonly argv: string[] }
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
interface PatternState { cmd: Cmd | null; from: number; cmdFrom: number; seen: boolean; paren?: boolean }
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
interface Pushed { dir: string | null; rest: Pushed | null }
export interface AnchorFrame { end: number; cwd: string | null; pushed: Pushed | null; rest: AnchorFrame | null }
export interface AnchorState { cwd: string | null; pushed: Pushed | null; frames: AnchorFrame | null }
export type NormFn = (target: string) => string;
export interface Anchor { (index: number): string | null; tooLong: number }
// `beside`: what the target reads as where the shell surely stands in the project root at `from`, its `find` (readPwdRoots).
export interface WriteTarget { raw: string; index: number; what: string; verb: string; argv?: string[]; unknown?: boolean; covers?: boolean; unread?: string; xargs?: boolean; beside?: string; from?: number }
export interface WritesOpts { landing?: boolean | undefined; finds?: boolean | undefined; nest?: number | undefined }
export interface PsRow { out: string[]; values: string[]; at: number; before: string[]; what: string; extracts?: boolean }
export interface GitCall { at: number; cmd: Cmd; cand: Cand; end: number | undefined; stop: number; sub: string | null; subAt: number; subRaw: string; subEnd: number; opaque: boolean; argv: string[]; args: Tok[]; dirs: string[]; config: string[]; configEnv: string[]; gitDir: string | null; workTree: string | null; via: string | null; xargs: boolean }
// `name` is the full long option a word was read as; absent for a short flag.
export interface FlagValue { value: string | undefined; skip: number; name?: string }
export interface TarPlan { mode: string; archive: string | null; dirs: string[]; strip: number; renamed: boolean; absolute: boolean }
export interface UnzipPlan { archive: string | null; dir: string | null; junk: boolean; extracts: boolean }
export interface CopyPlan { sources: string[]; dest: string | null | undefined; intoDir: boolean; fileDest: boolean; recursive: boolean; parents: boolean; symbolic: boolean }
export interface CommandWord { at: number; name: string; argv: string[]; via: string | null; chain: readonly string[]; cmd: Cmd; cand: Cand }
export interface RuntimeScript { body: string; index: number; runtime: string; shellExpands: boolean | undefined; argv?: string[] }
type Budget = ReturnType<typeof scanBudget>;
export interface Unread { at: number; why: string; path: string | null; force?: boolean }
interface ScriptText { text: string; unread?: undefined; why?: undefined; path?: undefined }
export interface UnreadFile { unread: true; path: string; why: string; text?: undefined }
export type ScriptRead = ScriptText | UnreadFile;
export interface Run { budget: Budget; unread: Unread[]; listing: Map<string, Set<string> | null>; stats: Map<string, Stats | null>; files: Map<string, ScriptRead | null>; aliasTables: Map<string, AliasTable>; spawns: number; packages: Map<string, PackageInfo | null>; makefiles: Map<string, MakefileInfo | null>; real: Map<string, string>; aliasAdded: number }
export interface RunOpts { budget?: Budget | undefined }
export interface EscapeRead { text: string; len: number; stop?: boolean }
export interface PrintRead { text: string; odd: boolean }
export interface PackageRead { dir: string; file: string; scripts: Record<string, unknown>; name?: unknown; workspaces?: string[] | { packages?: string[] }; unread?: undefined; why?: undefined }
interface PackageUnread { dir: string; file: string; unread: true; why: string; scripts?: undefined; name?: undefined; workspaces?: undefined }
export type PackageInfo = PackageRead | PackageUnread;
export interface WorkspaceFolder { dir: string; isLink: boolean }
export interface MakeRule { prereqs: string[]; recipe: string[] }
interface MakefileRead { rules: Map<string, MakeRule>; vars: Map<string, string>; first: string | null; includesUnread: boolean; dir: string; path: string; unread?: undefined; why?: undefined }
interface MakefileUnread { unread: true; path: string; why: string }
export type MakefileInfo = MakefileRead | MakefileUnread;
export interface ScriptCwd { text: string; cwd: string }
export interface ScanOpts { run?: Run | undefined; cwd?: string | null | undefined; files?: boolean | undefined; aliases?: boolean | undefined; landing?: boolean | undefined; finds?: boolean | undefined; depth?: number | undefined; path?: string | null | undefined; budget?: Budget | undefined; home?: string | undefined; project?: string | null | undefined; reading?: Reading | undefined }
export interface RunnerLine { text: string; mapped: boolean; bound?: boolean; at?: number; end?: number }
interface SensitiveRun { text: string; cwd: string | null }
export interface SensitiveRuns extends Array<SensitiveRun> { unread?: boolean }
export interface BlockMaps { byOpen: Map<number, PFrame>; byClose: Map<number, PFrame>; endAt: Map<number, Cmd>; opener: Map<Cmd, Cmd> }
export interface LoopHead { close: number; list: Tok[]; nameAt: number }
export interface Carried { text: string; at: number; end: number; mapped: boolean; cwd?: string | null | undefined; path?: string | undefined; sourced?: boolean | undefined; atExit?: boolean | undefined; bound?: boolean | undefined; runner?: boolean | undefined }
export interface CarriedList extends Array<Carried> { unread?: Unread[] }
export interface Fetched { text: string; cwd?: string | null | undefined; path?: string | undefined }
export type PosArgs = { unknown: true; git: boolean; list?: undefined } | { list: string[]; unknown?: undefined; git?: undefined }
export interface SetEntry { at: number; end: number; frame: PFrame | null; words: Tok[]; args: PosArgs | null; i?: number }
interface NameUnknown { unknown: true; git: boolean; unset?: boolean | undefined; v?: undefined; els?: undefined }
interface NameKnown { unknown?: undefined; git?: undefined; unset?: undefined; v: string; els?: string[] | undefined }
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
interface AliasErr { error: string; map?: undefined; run?: undefined; top?: undefined }
export interface AliasOk { error?: undefined; map: Map<string, string>; run: (argv: string[]) => SpawnSyncReturns<string>; top?: string | null | undefined }
export type AliasTable = AliasErr | AliasOk
export interface AliasPass { text: string; reps: [number, number, number][]; unread: number }
export interface GitRegion { from: number; to: number; cwd: string; trail: number[] }
export interface GitText { command: string; parsed: Parsed | null; calls: GitCall[]; regions: GitRegion[]; unreadAt: number; callDir: (call: GitCall) => string | null; literalAt: (name: string, at: number) => string | null; vars: ShellVars | null; orderOf: (a: number, b: number) => number; failed?: string; others?: { parsed: Parsed; vars: ShellVars }[] }
export interface ScannedScript { at: number; path: string | null; cmds: Cmd[]; expandVars: (t: string, at?: number) => string; cds: Cd[]; carried: ScannedScript[]; runtimes: RuntimeScript[] }
export interface ShellScan { command: string; quoted: Span[]; inQuotes: (i: number) => boolean; expandVars: (t: string, at?: number) => string; cds: Cd[]; targets: WriteTarget[]; gitWrites: number[]; aliasUnreadAt: number; unread: Unread[]; cmds?: Cmd[]; carried?: ScannedScript[]; runtimes?: RuntimeScript[]; second?: Reading[] }
