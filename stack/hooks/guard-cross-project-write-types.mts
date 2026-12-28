// guard-cross-project-write-types.mts - the shapes guard-cross-project-write-command.mts, its state cell and its parts (-allow, -base, -helpers, -plugin, -reads, -roots) share.
export type Payload = { tool_name?: string | undefined, tool_input?: Record<string, unknown> | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined, session_id?: string | undefined, transcript_path?: string | undefined };
export type ReadHit = { tool: string | undefined, path: string, search: boolean, lands?: string };
export type MemberMemory = { dir: string, root: string };
export type MemoryDirs = { members: MemberMemory[], own: string[] };
// One `Edit(...)` deny rule as a folder: the rule text, the folder it names (through realish) and the settings file that holds it.
export type DenyRoot = { rule: string, dir: string, file: string };
export type CrossRead = typeof import('./cross-read.mts');
export type Prelude = typeof import('./hook-prelude.mts');
export type ReadHitList = [ReadHit, ...ReadHit[]];
