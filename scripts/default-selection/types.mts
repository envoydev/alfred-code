import type { Picks, Recs as StackRecs } from '../stack-select-command.mts';
import type { RecsWithConditions } from '../recs-conditions/types.mts';

export type { Picks };

/** `meta/recommendations.json`, the members the default selection reads: the stack seeds and the left-out conditions. */
export type Recs = StackRecs & RecsWithConditions;

/** The names `scan-evidence` found, per layer (its `found` map). */
export type EvidenceFound = { skills?: Record<string, string>; plugins?: Record<string, string> };

/** What the recommendations give a project, before the graph closes it. */
export type DefaultPicks = { picks: Picks; stacks: string[]; evidence: string[]; leftOut: string[] };

/** The default selection of a project: the selection-file text, the stacks and evidence it follows, the plugins the data left out. */
export type DefaultSelection = { text: string; stacks: string[]; evidence: string[]; leftOut: string[]; needsSurface: boolean };
