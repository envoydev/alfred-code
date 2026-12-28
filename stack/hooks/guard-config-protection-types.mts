// guard-config-protection-types.mts - the shapes guard-config-protection-command.mts, its state cell and its parts share.
export type ToolInput = Record<string, unknown>;
export type Edit = { old_string?: unknown, new_string?: unknown, replace_all?: unknown };
// A word of a command as the path it names; null when the shell computes it.
export type Resolver = (word: string | undefined) => string | null;
export type Payload = { cwd?: string, session_id?: unknown, agent_id?: unknown, tool_use_id?: unknown, hook_event_name?: string, tool_name?: string, tool_input?: ToolInput, cursor_version?: unknown };
export type WatchedFile = { abs: string, shown: string, kind?: 'settings' | 'variables' };
// `listFiles`: the folded real paths in `files` that are a data root's variables.json (the rest are settings files).
// A folded path is a key to compare with, never one to read (a case-sensitive volume holds no file there): `reals` gives each key's path on disk, `dropInsAt` the drop-ins'.
export type Watched = { files: Map<string, string>, reals: Map<string, string>, listFiles: Set<string>, dropIns: string | null, dropInsAt: string };
// `allow`: the folders the key of a variables.json lists; `allowEnv`: the folders the env variable of a settings file lists; `allowNamed`: the text names the list without a parse that says what it holds.
export type State = { off: Set<string>, all: boolean, twins: Set<string>, core: boolean, coreOn: Set<string> | undefined, coreOff?: Set<string>, autoRun: boolean, presence: string | undefined, allow: Set<string>, allowEnv: Set<string>, allowNamed: boolean };
export type SettingsState = State & { coreOn: Set<string>, coreOff: Set<string> };
export type Hit = WatchedFile & { added: string[], twins: string[], all: boolean, core?: boolean, autoRun?: boolean, presence?: boolean, twinFile?: string, unread?: string, removed?: boolean, cli?: boolean, allowAdded?: string[], untracks?: boolean };
// `w`: the folded key of the watched path; `at`: the path itself, the one that is read; `from`: the source that lands on it, null when it is unknown; `text`: what an archive entry
// lands, null when it cannot be read; `kind`: 'settings', 'variables', 'twin' or 'dropins'; `deep`: the watched path lies under the place the source lands on; `src`: that source.
export type Landing = { w: string, at: string, kind: string, from?: string | null, deep?: boolean, src?: string | null, text?: string | null };
export type LandingContext = { how?: string, carried?: (src: string) => State | null, unsure?: boolean, ownInput?: boolean };
export type ArchiveEntry = { type: string, read: () => string | null };
export type PluginAct = { verb: string, id: string, scope: string, given: string | null, folder: number, at: number };
export type ScanTarget = { verb?: string, raw?: string, index: number, argv?: string[], what?: string, xargs?: boolean };
export type Scan = { cds: unknown, targets: ScanTarget[], expandVars: (text: string, at: number) => string, cmds?: import('./shell-writes.mts').Cmd[] };
export type CopyPlan = { sources: string[], dest: string | null, intoDir: boolean, fileDest: boolean, recursive: boolean, parents: boolean, symbolic: boolean };
type ExtractPlan = { mode?: string, archive: string | null, strip: number, renamed?: boolean, absolute?: boolean, junk?: boolean, extracts?: boolean };
export interface Shell
{
  heredocsOf: (command: string) => Array<{ bodyStart: number, bodyEnd: number }>;
  quotedSpans: (text: string) => Array<[number, number]>;
  blankHeredocs: (text: string) => string;
  blankComments: (text: string) => string;
  unquote: (text: string) => string;
  isVar: (text: string) => boolean;
  anchorAt: (cds: unknown, index: number, root: string, norm: (text: string) => string) => string | null;
  scanShell: (command: string, options: { cwd: string, landing: boolean }) => Scan;
  carriedScripts: (command: string, options: { cwd: string }) => Array<{ text: string, cwd?: string | null }> & { unread?: unknown[] };
  gitCalls: (text: string) => Array<import('./shell-writes.mts').GitCall>;
  commandWords: (command: string) => Array<{ at: number, name: string, argv: string[] }>;
  shellWords: (text: string) => string[];
  commandIndex: (words: string[]) => number;
  PS_COPY: Set<string>;
  copyPlan: (verb: string, argv: string[]) => CopyPlan;
  psCopyPlan: (verb: string, words: string[]) => CopyPlan;
  tarPlan: (argv: string[]) => ExtractPlan;
  unzipPlan: (argv: string[]) => ExtractPlan;
  isShellTool: (toolName: unknown) => boolean;
}
export interface Prelude
{
  envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined;
  standDown: (hook: string) => boolean;
  neverSetUp: () => boolean;
  verdictFields: () => object;
  askOrBlock: (input: Payload, text: string, options: { guard: string, cls: string, route?: unknown }) => unknown;
  blockExitCode: (input: Payload, verdict: unknown) => number;
  PROTECTIVE: Set<string>;
  HOOK_RENAMED: Record<string, string>;
}
