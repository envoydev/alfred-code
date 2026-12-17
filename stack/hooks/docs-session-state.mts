// docs-session-state.mts - the per-run state of docs-session-command.mts, as one cell (Rule S of the file-splits plan).
// The command file is imported afresh on every run and assigns each field at the place its `let` or `const` stood, so a run starts from the
// values it started from before; the parts of the hook read and write the fields here and keep no state of their own.
import type { Docs, HookInput, Owner, Part, PlanStatusEngine, PrefsReader, DeadRow, ShellReader } from './docs-session-types.mts';
export type DocsSessionState = {
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined;
  unattended: (input?: HookInput, env?: NodeJS.ProcessEnv) => boolean;
  stopHeld: (input: HookInput) => boolean;
  markHeld: (input: HookInput) => void;
  partOff: (hook: string, part: Part) => boolean;
  PROCESS_START: number;
  OWN_START: number;
  DEADLINE: number | null;
  PHASES: Record<string, number>;
  MEMBER: string;
  MEMBER_REL: string;
  PATH_LINE: string;
  HOME: string | null;
  OWNER: Owner;
  swept: boolean;
  ENTRY: { claim: string, text: string } | null;
  WROTE: boolean;
  HINT: string;
  startNote: string;
  isShellTool: (name: string | undefined) => boolean;
  shellReader: ShellReader | null;
  RUN: { root: string, input: HookInput } | null;
  DOCS: Docs | null;
  planStatusMod: PlanStatusEngine | null | undefined;
  deadFromWitnesses: DeadRow[] | null;
  ORIENTED_LINE: RegExp;
  prefsReader: PrefsReader | null | undefined;
};
export const docsSessionState = {} as DocsSessionState;
