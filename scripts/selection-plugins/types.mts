// The shapes of the selection's plugin set.
import type { Recs, placement } from '../plugin-placement.mts';
import type { Graph } from '../stack-select-command.mts';

/** The items a selection file names. */
export interface Picked { skills: Set<string>; agents: Set<string>; mcps: Set<string> }
export interface ItemLists { skills: string[]; agents: string[] }
/** What a caller hands in place of the repository's own placement. */
export interface PlaceOptions { placement?: ReturnType<typeof placement> | undefined; graph?: Graph | undefined; recs?: Recs | undefined }
