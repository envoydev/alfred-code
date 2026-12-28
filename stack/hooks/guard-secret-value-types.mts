// guard-secret-value-types.mts - the type aliases of guard-secret-value-command.mts, moved out unchanged (file-splits plan, task A8).
// Types only: the command file and every part import them with `import type`.
export type Env = Record<string, string | undefined>;
/** a name, its value, and how the value is judged ('pos', 'always' or by its key) */
export type Pair = [string, string | null, (string | undefined)?];
export type PairReader = (lines: string[], meaningful: string[], text: string, file: string) => Pair[];
export type OtherPairs = { kind: string, pairs: Pair[] };
export type ReadWindow = { offset?: unknown, limit?: unknown };
export type Lookup = { found: boolean, v?: unknown };
export type DenyStore = { file: string, root: string | null, real: string };
export type SecretChain = typeof import('./secret-chain.mts');
export type Masker = (value: string) => string;
/** the shape `shaped` below verifies before any read of it */
export type ToolResponse = { stdout: string, stderr: string, isImage?: unknown };
export type ShortLink = { token: string, host: string, seconds: number, kind: string, key: string };
export type LedgerDetail = { branch?: unknown, kind?: unknown, [field: string]: unknown };
export type ParsedShell = ReturnType<typeof import('./shell-writes.mts').parseShell> & { cds: Array<{ index: number }> };
export type Prelude = typeof import('./hook-prelude.mts');
export type JsonObject = Record<string, unknown>;
export type SensitiveChain = { values: Record<string, string>, from: Record<string, string>, files: Record<string, string> };
export type PrintedValue = { key: string, value: string, any: boolean };
export type ValueSource = { key: string, source: string, file: string | null };
export type LineRedactor = { line: (raw: string) => string, masked: () => number };
export type ShellEntry = { sh: ShellText, name: string, argv: string[], at: number, cmd: { redirs: Array<{ op: string, target?: { s: number, e: number } | null }>, words: Array<{ raw?: string }>, elem?: unknown, stage: number, index: number } };
export type ShellText = { text: string, P: ParsedShell, cwd: string, expand: (word: string, at: number) => string };
/** a credential file's name as a word gives it: `open` where a glob follows it */
export type Wanted = { name: string, open: boolean };
/** the path segments a word leads to a credential file by, where no folder can be told from it */
export type Unled = { key: string, glob: boolean, parts: RegExp[] };
/** `lost`: the files of the names a lost cd leaves, null where they could not all be read; `timedOut`: its time ended it */
export type NamedFiles = { lost: string[] | null, unled: string[], partial: boolean, timedOut: boolean };
export type ToolInput = { command?: unknown, run_in_background?: unknown, file_path?: unknown, offset?: unknown, limit?: unknown, paths?: unknown, path?: unknown, source?: unknown, uri?: unknown, head?: unknown, pattern?: unknown, output_mode?: unknown, glob?: unknown, type?: unknown, multiline?: unknown, '-i'?: unknown };
export type Payload = {
  tool_name?: string,
  tool_input?: ToolInput | null,
  tool_response?: unknown,
  tool_output?: unknown,
  error?: unknown,
  cwd?: string,
  session_id?: string,
  hook_event_name?: string,
  agent_id?: string,
  tool_use_id?: string,
  permission_mode?: string,
  transcript_path?: string,
};
