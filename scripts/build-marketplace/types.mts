// The shapes of the core plugin's manifest and of what it is generated from (scripts/build-marketplace/).
import type { placement, Recs } from '../plugin-placement.mts';
import type { Graph } from '../stack-select-command.mts';

type Placement = ReturnType<typeof placement>;
interface Author { name: string; url: string }
/** What setup-plugin/.claude-plugin/plugin.json holds of the core. */
export interface SetupManifest { version?: string; commands?: unknown[]; description?: string }
export interface HookCommand { type?: string; if?: string; command: string; args?: string[]; timeout?: number; async?: boolean; onFailure?: string | undefined; statusMessage?: string | undefined }
export interface HookGroup { matcher?: string; hooks: HookCommand[] }
export type HooksBlock = Record<string, HookGroup[]>;
/** One row of the manifest's wiring table, read: the hook file, its event and what narrows it. */
export interface Wiring { file: string; event: string; matcher?: string; args?: string[] }
export interface BuildOptions
{
    placement?: Placement;
    version?: string;
    author?: Author;
    setupManifest?: string;
    sourceDir?: string;
    wirings?: Wiring[];
    graph?: Graph | undefined;
    recs?: Recs | undefined;
}
/** Everything the core entry is composed from, each read already. */
export interface CoreParts { place: Placement; setup: SetupManifest; version: string; author: Author; stackHooks: HooksBlock }
export interface CoreEntry
{
    name: string;
    version: string;
    description: string | undefined;
    author: Author;
    homepage: string;
    repository: string;
    license: string;
    keywords: string[];
    userConfig: { hook_profile: { type: string; title: string; description: string; default: string } };
    commands: string[];
    skills: string[];
    agents?: string[];
    hooks: HooksBlock;
}
