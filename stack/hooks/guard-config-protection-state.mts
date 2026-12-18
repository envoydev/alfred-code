// guard-config-protection-state.mts - the per-run state of guard-config-protection-command.mts, as one cell (Rule S of the file-splits plan).
// The command file is imported afresh on every run and assigns each field at the place its `let` or `const` stood, so a run starts from the
// values it started from before; the parts of the hook read and write the fields here and keep no state of their own.
import type { Payload, Watched } from './guard-config-protection-types.mts';
export type GuardConfigProtectionState = {
  envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined;
  nativePath: (p: unknown) => string;
  payload: Payload;
  ROOT: string;
  CWD: string;
  HOME_DIR: string;
  HOOKS_DIR: string;
  watched: Watched | null;
  coreKeptNote: string | null;
};
export const guardConfigProtectionState = {} as GuardConfigProtectionState;
