// guard-read-whole-file-state.mts - the per-run state of guard-read-whole-file-command.mts, as one cell (Rule S of the file-splits plan).
// The command file is imported afresh on every run and assigns each field at the place its `let` or `const` stood, so a run starts from the
// values it started from before; the parts of the hook read and write the fields here and keep no state of their own.
import type { Heredoc, Payload, ShellWrites } from './guard-read-whole-file-types.mts';
export type GuardReadWholeFileState = {
  envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined;
  payload: Payload;
  anchorDirs: string[];
  here: string | null;
  actorKey: string;
  JUDGE_WORK: { used: number, max: number };
  nativePath: (p: unknown) => string;
  VIRTUAL: Map<string, { lc: number, bytes: number }>;
  unfollowedCd: boolean;
  blankHeredocs: (c: string, known?: Heredoc[]) => string;
  heredocsOf: (c: string) => Heredoc[];
  heredocBody: (c: string, h: Heredoc) => string;
  heredocVerbatim: (c: string, h: Heredoc) => boolean;
  heredocSubstitutions: (body: string) => Array<{ from: number, to: number }>;
  commandIndex: (words: string[]) => number;
  groupsAsCuts: (t: string) => string;
  loaded: Map<string, string> | null | undefined;
  loopMemo: { command: string | null, echoes: boolean };
  shellWrites: ShellWrites | null;
  UNGOVERNED_MD: RegExp;
};
export const guardReadWholeFileState = {} as GuardReadWholeFileState;
