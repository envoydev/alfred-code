import type { LeftOut } from '../recs-conditions/types.mts';

export type Layer = 'skills' | 'agents' | 'rules' | 'hooks' | 'mcps' | 'plugins';
export type Category = 'skill' | 'agent' | 'rule' | 'hook' | 'mcp' | 'plugin';
/** A selection or an inventory: a list of names per layer (a layer may be absent). */
export type Selection = Record<string, string[] | undefined>;
/** The same, read by layer name only. */
export type Picks = { [L in Layer]?: string[] | undefined };
export type EvidenceCatalog = { skills?: Record<string, unknown> | undefined; mcps?: Record<string, unknown> | undefined; plugins?: Record<string, unknown> | undefined };
export type SkillNode = { mcps: string[]; plugins: string[] };
export type GraphNode = SkillNode & { skills: string[]; agents: string[] };
export type Graph = { rules: Record<string, GraphNode>; agents: Record<string, GraphNode>; skills: Record<string, SkillNode>; mcps?: Record<string, { skills?: string[] }> | undefined; catalog: { mcps: string[]; plugins: string[]; hooks?: string[] | undefined; dependencyPlugins?: string[] | undefined } };
export type Closure = { skills: string[]; agents: string[]; rules: string[]; mcps: string[]; plugins: string[]; hooks: string[]; reasons: Record<string, string> };
export type Need = { need: string; how: string; because?: string | undefined };
export type When = { optionIncludes?: [string, string]; mcp?: string; plugin?: string; skillPrefix?: string; option?: string };
export type Prereq = { bin: string; need: string; how: string; severity?: string; init?: boolean; env?: string; when?: When; because?: string };
/** A `manual` plan carries need and how. */
export type ForgeCli = { action: string; need?: string | undefined; how?: string | undefined };
export type Detected = { bins: Record<string, boolean>; envs: Record<string, boolean>; forgeCli?: ForgeCli | null | undefined };
export type Unknown = { category: Category; name: string };
/** The four cells of a layer table's row. */
export type Row4 = [string, string, string, string];
export type Orphan = { category: string; name: string; why: string };
export type Recs = { always?: Record<string, string[] | undefined>; general?: (Picks & { notes?: Record<string, Record<string, string> | undefined> | undefined }) | undefined; stacks?: Record<string, Picks> | undefined };
export type TableRow = { n: number; name: string; status: string; why: string; held: boolean };
export type TableOptions = { raw?: Selection | undefined; recs?: Recs | null | undefined; stacks?: string[] | undefined; installed?: Selection | null | undefined; inherited?: Selection | null | undefined; ignoredRules?: string[] | undefined; dropped?: Selection | null | undefined; orphans?: Orphan[] | undefined; evidence?: Found | null | undefined; always?: Record<string, string[] | undefined> | undefined; leftOut?: LeftOut[] | undefined };
/** What a run prints an installed item as: redundant with the stacks that own it, missing with who needs it. */
export type RedundantRow = { category: Category; name: string; ownedBy: string; why?: string };
export type MissingRow = { category: Category; name: string; neededBy: string };
/** The evidence scan's `found` map: per layer, the matched signal of each name. */
export type Found = Record<string, Record<string, string> | undefined>;
type EvidenceCategory = 'skill' | 'mcp' | 'plugin';
export type EvidenceGaps = { missing: { category: EvidenceCategory; name: string; signal: string }[]; unevidenced: { category: EvidenceCategory; name: string }[] };
export type Judgment = { overlaps?: { items?: string[]; shared?: string; gaps?: Record<string, string> }[]; occasionBound?: Record<string, string> };
export type PrereqOptions = { forgeCli?: boolean; deferInit?: boolean; [key: string]: unknown };
export type PrereqReport = { blockers: Need[]; warnings: Need[]; deferred: Need[]; ok: boolean };
/** A raw selection closed over the baseline, with what it named that the graph does not know. */
export type Closed = { raw: Selection; unknown: Unknown[]; always: Record<string, string[] | undefined>; closure: Closure };
