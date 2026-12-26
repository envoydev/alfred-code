// layout-types.mts - the shapes the parts of the layout engine share. Copied beside layout.mts (HOOK_ENGINES); nothing here runs.
export type Env = NodeJS.ProcessEnv;
export interface IgnoreEntry { category: string; name: string }
// A plan as planFiles lists it: `dir` is null for a flat one.
export interface PlanFile { id: string; shape: 'folder' | 'flat'; md: string; dir: string | null; mtimeMs: number }
// A row of LAYOUT_MOVES: a split of flow/, a move of one folder or file, or a folder removed where it is empty.
export interface FlowMove { from: string; base: 'data'; split: 'flow'; to?: undefined; file?: undefined; rename?: undefined; lintOnly?: boolean | undefined; removeIfEmpty?: undefined }
export interface FolderMove { from: string; base: 'data' | 'docs'; to: string; split?: undefined; file?: true | undefined; rename?: Record<string, string> | undefined; lintOnly?: boolean | undefined; removeIfEmpty?: undefined }
export interface EmptyMove { from: string; removeIfEmpty: true; base?: undefined; to?: undefined; split?: undefined; file?: undefined; rename?: undefined; lintOnly?: boolean | undefined }
export type LayoutMove = FlowMove | FolderMove | EmptyMove;
// A linked member above a project: `kept` holds the lines it keeps for the holder just below it.
export interface Member { root: string; rel: string; dataRoot: string; ignores: IgnoreEntry[]; kept: string[] }
export interface MemoryOpts { env?: Env | undefined; home?: string | undefined; managed?: string | undefined; platform?: string | undefined }
// One dotenv file: `bad` holds the numbers of the lines that are no KEY=value line.
export interface Dotenv { values: Record<string, string>; bad: number[] }
// A position in a file's text, 1-based.
export interface VariablesPos { line: number; column: number }
// One variables file as read, either format. `bad`: a dotenv line number or a JSON key; `caseOff`: [written, right].
export interface VariablesRead { values: Record<string, string>; bad: Array<number | string>; malformed: VariablesPos | null; envSpelled: string[]; caseOff: Array<[string, string]> }
// The folders of the key and why the key is not read: `problem` is null for a key that reads (empty and absent included) and for a
// file that is no object (fileNotes names a malformed file). One bad item drops every item.
export interface AllowOutsideRead { entries: string[]; problem: string | null }
// What the refusal rule needs, all resolved by the caller (the guard, which owns the file system): `root` the project root, `home` the home
// folder ('' when unknown), `accountDirs` each Claude account folder, `accountPrefix` the `~/.claude-` prefix (null for none), `pluginTrees`
// each account's `plugins` folder, `pluginRoot` CLAUDE_PLUGIN_ROOT, `fold` the platform's case fold (lower case on win32, else the path itself).
export interface AllowRefusalContext { root: string; home: string; accountDirs: readonly string[]; accountPrefix: string | null; pluginTrees: readonly string[]; pluginRoot: string | null; fold: (p: string) => string }
// `error` is '' when the value reads; on an error the read is the default both, `saved` true (a value is there, it is wrong).
export interface AgentsRead { value: string; claude: boolean; cursor: boolean; saved: boolean; error: string; from: string }
/** A variables file that is there and gives no values: its name, and the reason with no value of the file in it. */
export interface UnreadVariables { name: string; why: string; member?: boolean }
// A mode key a workspace member's mode file gave: its value, the member's place and the file.
export interface InheritedMode { value: string; from: string; file: string }
