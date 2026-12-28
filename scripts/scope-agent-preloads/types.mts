// The shapes of the seats' generated `skills:` lines.
import type { Recs } from '../plugin-placement.mts';
import type { Graph } from '../stack-select-command.mts';

/** The placement as far as this script reads it: what each plugin carries, and the library's skills. */
export interface Place { plugins: Record<string, { skills: string[]; agents: string[] }>; library: { skills: string[] } }
/** What a test hands in place of the repository's own. */
export interface ScopedOptions { placement?: Place; agentsDir?: string; graph?: Graph | undefined; recs?: Recs | undefined }
/** A seat file's `skills:` list as written: the block, where it starts in the file and the names in it. */
export interface Preloads { block: string; at: number; names: string[] }
/** One seat with a `skills:` list: the block as written, the block its placement needs and what keeps it from being written. */
export interface PreloadRow { file: string; agent: string; plugin: string; text: string; at: number; block: string; wanted: string; problem: string | null }
