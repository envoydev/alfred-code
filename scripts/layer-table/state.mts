// state.mts - the load-time state of guard-layer-table-command.mts, as one cell (Rule S of the file-splits plan).
// The command file assigns each field at the place its `let` or `const` stood, and the parts of the gate read the fields here and keep no state of their own. The gate runs as its own process, so the cell lives as long as the file did.
import type { Payload } from './types.mts';
export type LayerTableState = {
  payload: Payload;
  ownId: string;
  EVENT: string;
  ENTRY_FILE: string;
  unsetRepo: boolean;
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => unknown;
  harnessPrompt: (prompt: string) => boolean;
  askTimedOut: (response: string) => boolean;
};
export const layerTableState = {} as LayerTableState;
