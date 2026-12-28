// state.mts - the load-time state of guard-layer-table-command.mts, as one cell (Rule S of the file-splits plan).
// The command file assigns every field before a part of the gate reads one, and the parts keep no state of their own. The gate runs as its own process, so the cell lives for one call.
import type { Payload } from './types.mts';
type LayerTableState = {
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
