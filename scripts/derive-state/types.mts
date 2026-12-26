// The shapes the derivation reads and gives.
import type { placement } from '../plugin-placement.mts';
import type { Graph } from '../stack-select-command.mts';
import type { RouteFlags } from '../install/plugins-command.mts';

export type Place = ReturnType<typeof placement>;
export type Kind = 'skill' | 'agent' | 'rule' | 'hook';
export type ItemKind = 'skills' | 'agents';
export type Copied = { skills?: string[] | undefined; agents?: string[] | undefined };
export type Added = { category: Kind; name: string; from?: string | undefined; oldOnDisk?: boolean | undefined };
export type Row = { category: Kind; name: string; verdict: string; entry: string | null; from?: string; oldOnDisk?: boolean; wasOff?: boolean; enables?: string[]; copies?: string[]; recommend?: string };
export type AlwaysSet = Record<string, string[] | undefined>;
export type DerivedRoutes = { hooks: boolean; skills: boolean };
export type Copy = { name: string; chars: number };
export type Floor = { entries: string[]; skipped: string[]; skills: { count: number; chars: number }; agents: { count: number; denied: string[]; chars: number }; chars: number };
export type Inventory = Record<string, (string | { name: string })[] | undefined>;
export type Delta = { add: string[]; drop: string[]; keptOff: string[]; keepParked: string[] };
type Answered = { hooks?: boolean; agents?: boolean };
export type WritableOptions = { routes?: RouteFlags | undefined; answered?: Answered | undefined; wired?: string[] | null | undefined; shipped?: string[] | undefined };
export type HooksState = { on: string[]; off: string[]; answered: boolean };
export type InstalledOptions = { plugins?: unknown[] | undefined; deny?: unknown; hooksOff?: unknown; routes?: RouteFlags | undefined; sourceDir?: string | undefined; core?: string | undefined; picks?: Iterable<string> | null | undefined; managedSeats?: string[] | undefined };
export type CarriedOptions = { stamp?: Record<string, unknown[] | undefined> | undefined; enabled?: string[] | undefined; parked?: string[] | undefined; deny?: unknown; routes?: RouteFlags | undefined };
export type ClassifyOptions = { added?: Added[] | undefined; plugins?: unknown[] | null | undefined; parked?: string[] | undefined; deny?: unknown; hooksOff?: unknown; noneBefore?: boolean | undefined; routes?: RouteFlags | undefined; always?: AlwaysSet | undefined; hasHooks?: boolean | undefined; copied?: Copied | null | undefined; picked?: Record<string, Set<string> | undefined> | null | undefined; sourceDir?: string | undefined };
// What a release ships and a project holds, as `classifyItems` reads them. `enabled` null: the plugin listing could not be read.
export type ReleaseFacts = { place: Place; graph: Graph | null; always: AlwaysSet; ships: Record<Kind, Set<string>> };
export type ProjectFacts = { enabled: Set<string> | null; parked: Set<string>; denied: Set<string>; hooksOff: unknown; noneBefore: boolean; routes: RouteFlags; hasHooks: boolean; copied: Copied | null; picked: Record<string, Set<string> | undefined> | null };
