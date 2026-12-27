// The shapes the parts of preferences-session.js share.
export interface DocDef { key: string; file: string; entries?: boolean; sectioned?: boolean }
export type Doc = DocDef & { path: string; rel: string; text: string; ancestor?: boolean };
export interface AncestorDir { dir: string; skip: Set<string> }
export interface Member { root: string; rel: string; key: string }
export interface Context
{
  home: string; start: string; bases: string[]; prefs: string; prefsDirs: string[]; ancestorDirs: AncestorDir[];
  dataRel: string; docsRel: string; plans: string[];
  ledger?: string; member?: string; sid?: string; scratchpad?: string;
}
export type Reach = (target: string) => boolean;
// `from` and `to` are 1-based lines, as `sed -n` counts them.
export interface Section { heading: string; id: string; mark: string; from: number; to: number; covers: string[]; reach: Reach[]; locked: string; text: string; rules: string }
export interface ParsedDoc { preamble: string; sections: Section[]; lastLine: number; lineCount: number }
export interface Need { doc: Doc; want?: Section[]; fresh?: boolean }
// The parts of a hand-over: the pasted text, what is only named, what waits for the next call, and the marks it earns.
export interface CodeParts { parts: string[]; named: string[]; later: string[]; laterRel: string; marks: string[]; used: number }
export interface HandOver { text: string; marks: string[]; used: number }
export type HandOverMode = 'change' | 'read' | 'review' | 'design';
export interface SeatDocs { defs: DocDef[]; kind: string; hold?: string }
interface SeatFile { frontmatter: string }
export type Seat = SeatFile | 'other';
// The actor's record: a doc key or `<key>#<mark>` set to true, and the run's fields.
export type Marks = Record<string, unknown>;
// The two places a record is kept, and the keys a member's record drops.
export type RecordFiles = string[] & { strip?: string[] | null | undefined | false | '' };
export interface ToolInput
{
  [field: string]: unknown;
  file_path?: unknown; notebook_path?: unknown; relative_path?: unknown; command?: unknown; skill?: unknown; args?: unknown; dryRun?: unknown; offset?: unknown; limit?: unknown;
}
// A type, not an interface, so it fits the helpers that take any payload.
export type HookInput = {
  tool_name?: string | undefined; tool_input?: ToolInput | null | undefined; tool_use_id?: string | undefined; cwd?: string | undefined;
  hook_event_name?: string | undefined; agent_id?: string | undefined; agent_type?: string | undefined; session_id?: string | undefined; source?: string | undefined;
  command_name?: string | undefined; command_args?: unknown; prompt?: unknown; transcript_path?: unknown; scratchpad_dir?: unknown;
};
// A row's fields that make it a measurement (`mode`) or name the member it is of.
export interface RowExtra { mode?: string; member?: string }
export interface EntryPush { pieces: [string, string][]; files: RecordFiles; marks: Marks; sent: unknown[] }
// The one joined member a call belongs to, and the paths it names as that member holds them.
export interface CallOwner { member: Member | null; file: string; targets: string[]; git: boolean }
export interface TranscriptRow { type?: unknown; isMeta?: unknown; isCompactSummary?: unknown; interruptedMessageId?: unknown; message?: { content?: unknown } }
export interface RunKinds { review: boolean; arch: boolean }
// The one answer a hook run writes.
export interface Reply
{
  owe: (push: EntryPush | null) => void;
  context: (event: string, text: string) => void;
  hold: (input: HookInput, text: string) => void;
  settle: () => void;
}
// One hook run: `base` is the session's own project, `ctx` the project the call belongs to, a member's or the same one.
export interface Session { input: HookInput; start: string; base: Context; ctx: Context; owner: CallOwner | null; isMember: boolean; hasMembers: boolean; actor: string; files: RecordFiles; reply: Reply }
export type PrintedRange = [string, [number, number][]];
// The modules this hook loads lazily, each as its own module type: the prelude, and the capture-preferences scripts the
// library copy carries (required through their entries, which re-export these modules).
export type Prelude = typeof import('./hook-prelude.mts');
export type ToolsLib = typeof import('../skills/capture-preferences/scripts/tools-command.mts');
export type CaptureReader = typeof import('../skills/capture-preferences/scripts/preferences-command.mts');
export interface ForgeLib
{
  classifyCommand: (command: string, cwd?: string, options?: { parsed?: unknown }) => Iterable<{ concept: string; isUnmade?: boolean }>;
  classify: (input: unknown) => { concept: string } | null;
  PREF_HOLD: Set<string>;
}
interface ShellCmd { stage: number; index: number; words?: { src: string; e: number }[]; redirs?: { op: string; at: number; target?: { raw: string; e: number } | null }[] }
export interface ShellWord { name: string; argv: string[]; at: number; via?: string; cmd?: ShellCmd | null }
export type Layout = typeof import('./layout.mts');
export type RunStore = typeof import('./quality-run-store.mts');
export type ShellReader = typeof import('./shell-writes.mts');
