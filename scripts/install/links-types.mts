// The shapes of the library links (install/links.mts).
export type Stats = import('node:fs').Stats;
export type Log = (line: string) => void;
type ReportFn = (label: string, name: string) => void;
export type Report = { add: ReportFn, update: ReportFn, remove: ReportFn, keep: ReportFn };
export type Runtime = { spawnCommand: (bin: string, argv: readonly string[], opts: { cwd: string, encoding: BufferEncoding, stdio: ('ignore' | 'pipe')[], timeout?: number }) => { status: number | null, stdout: string | Buffer, error?: Error | undefined } };
export type LinkRow = { path: string, kind: string, hash: string };
export type Want = { kind: string, name: string };
export type Member = { root: string };
export type StoreHome = { dir: string, store: boolean };
export type Home = { dir: string, store: boolean, state: string };
/** What `syncLinks` hands each of its steps for one kind. */
export type KindRun = { projectRoot: string, kind: string, log: Log, report: Report };
