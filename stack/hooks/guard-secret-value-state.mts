// guard-secret-value-state.mts - the per-run state of guard-secret-value-command.mts, as one cell (Rule S of the file-splits plan).
// The command file is imported afresh on every run and assigns each field at the place its `let` or `const` stood, so a run starts from the
// values it started from before; the parts of the hook read and write the fields here and keep no state of their own.
import type { DenyStore, Env, Payload, SecretChain } from './guard-secret-value-types.mts';
export type GuardSecretValueState = {
  envOf: (env: Env, suffix: string) => string | undefined;
  unsetRepo: boolean;
  twinYield: ((session: string | undefined) => unknown) | null;
  HOME: string;
  nativePath: (p: string) => string;
  shellWrites: typeof import('./shell-writes.mts');
  payload: Payload;
  cwdAnchor: string | null;
  chainModule: SecretChain | null | undefined;
  denyStoreList: DenyStore[] | undefined;
};
export const guardSecretValueState = {} as GuardSecretValueState;
