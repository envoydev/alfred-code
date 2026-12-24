


export type DocDef = { key: string, file: string, entries?: boolean, sectioned?: boolean };
export type Doc = DocDef & { path: string, rel: string, text: string, ancestor?: boolean };
type AncestorDir = { dir: string, skip: Set<string> };
export type Member = { root: string, rel: string, key: string };
export type Context = { home: string, start: string, bases: string[], prefs: string, prefsDirs: string[], ancestorDirs: { dir: string, skip: Set<string> }[], dataRel: string, docsRel: string, plans: string[], ledger?: string, member?: string, sid?: string, scratchpad?: string };
export type Section = { heading: string, id: string, mark: string, from: number, to: number, covers: string[], reach: ((target: string) => boolean)[], locked: string, text: string, rules: string };
export type ParsedDoc = { preamble: string, sections: Section[], lastLine: number, lineCount: number };
export type Need = { doc: Doc, want?: Section[], fresh?: boolean };
export type SeatDocs = { defs: DocDef[], kind: string, hold?: string };
// The actor's record: a doc key or `<key>#<mark>` set to true, and the run's fields.
export type Marks = Record<string, unknown>;
// The two places a record is kept, and the keys a member's record drops.
export type RecordFiles = string[] & { strip?: string[] | null | undefined | false | '' };
export type HookInput = { tool_name?: string | undefined, tool_input?: ToolInput | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, agent_type?: string | undefined, session_id?: string | undefined, source?: string | undefined, command_name?: string | undefined, command_args?: unknown, prompt?: unknown, tool_use_id?: string | undefined, transcript_path?: unknown, scratchpad_dir?: unknown };
export type ToolInput = { [field: string]: unknown, file_path?: unknown, notebook_path?: unknown, relative_path?: unknown, command?: unknown, skill?: unknown, args?: unknown, dryRun?: unknown, offset?: unknown, limit?: unknown };
export type EntryPush = { pieces: [string, string][], files: RecordFiles, marks: Marks, sent: unknown[] };
export type SeatFile = { frontmatter: string };
type PrintedRange = { file: string, ranges: [number, number][] };
// The modules this hook loads lazily, each as its own module type: the prelude, and the capture-preferences scripts the
// library copy carries (required through their entries, which re-export these modules).
export type Prelude = typeof import('./hook-prelude.mts');
export type ToolsLib = typeof import('../skills/capture-preferences/scripts/tools-command.mts');
export type CaptureReader = typeof import('../skills/capture-preferences/scripts/preferences-command.mts');
export type ForgeLib = { classifyCommand: (command: string, cwd?: string, options?: { parsed?: unknown }) => Iterable<{ concept: string }>, classify: (input: unknown) => { concept: string } | null, PREF_HOLD: Set<string> };
export type ShellCmd = { stage: number, index: number, words?: { src: string, e: number }[], redirs?: { op: string, at: number, target?: { raw: string, e: number } | null }[] };
export type ShellWord = { name: string, argv: string[], at: number, via?: string, cmd?: ShellCmd | null };
export type Layout = typeof import('./layout.mts');
export type RunStore = typeof import('./quality-run-store.mts');
export type ShellReader = typeof import('./shell-writes.mts');
