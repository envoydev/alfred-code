// guard-cross-project-write-state.mts - the per-run state of guard-cross-project-write-command.mts, as one cell (Rule S of the file-splits plan).
// The command file is imported afresh on every run and assigns each field at the place its `let` or `const` stood, so a run starts from the
// values it started from before; the parts of the hook read and write the fields here and keep no state of their own.
import type { DenyRoot, MemoryDirs, Payload, ReadHit } from './guard-cross-project-write-types.mts';
import type { ShellScan } from './shell-writes.mts';
export type GuardCrossProjectWriteState = {
  unsetRepo: boolean;
  payload: Payload;
  PLUGIN_ONLY: boolean;
  readHits: ReadHit[] | null;
  nativePath: (p: unknown) => string;
  resolveOn: ((p: unknown, anchor?: string | null) => string) | null;
  realishSeen: Map<string, string>;
  realExisting: Map<string, string | null>;
  ROOT: string;
  effectiveAllow: string[];
  SESSION_ID: string | null;
  droppedScratch: string[];
  spacePrefix: string | null;
  spaceOk: boolean | '' | null;
  rootCommon: string | null | undefined;
  memoryDirs: MemoryDirs | undefined;
  boundary: string | null | undefined;
  SEAT: boolean;
  memoryFolder: string | null | undefined;
  PLUGIN_TREES: string[];
  PLUGIN_ROOT: string | null;
  OWN_ALLOW: string[];
  CORE_NAME: string;
  installedNames: Map<string, Set<string>>;
  PROJECTS_DIR: string | null;
  TRANSCRIPT: string | null;
  SHELL_CWD: string;
  gitAt: Map<string, boolean>;
  input: Record<string, unknown>;
  tool: string | undefined;
  HOME_REAL: string;
  CONFIG_DIRS: string[];
  workspaceRootList: string[] | undefined;
  memoryKeyList: Set<string> | undefined;
  grantedDirList: string[] | undefined;
  denyRead: { roots: DenyRoot[], granted: string[], unreadable: string | null } | undefined;
  shell: typeof import('./shell-writes.mts');
  scan: ShellScan;
  isVar: (s: string) => boolean;
  anchorNorm: (t: string) => string;
  anchorAt: (index: number) => string | null;
};
export const guardCrossProjectWriteState = {} as GuardCrossProjectWriteState;
