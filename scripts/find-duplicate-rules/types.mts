export interface Block { line: number; text: string }
export interface PinCopy { file: string; marker?: unknown }
interface PinRule { owner?: PinCopy; sites?: PinCopy[] }
export interface Registry { rules?: Record<string, PinRule> }
export interface CorpusFile { path: string; text: string }
export interface Sentence { file: string; block: number; line: number; text: string; shingles: Set<string> }
interface Home { file: string; line: number; text: string }
export interface Finding { score: number; pairs: number; homes: Home[] }
export interface Pair { x: number; y: number; n: number }
export interface Cluster { score: number; pairs: number; members: Map<number, number> }
export interface Options { threshold: number; minWords: number; limit: number; root: string }
export interface ScanInput { files: CorpusFile[]; registry: Registry | null | undefined; threshold?: number; minWords?: number }
export type ParsedOptions = { ok: true; options: Options } | { ok: false; problem: string };
// Two sentences joined by an unpinned match, by their place in the sentence list.
export interface Edge { x: number; y: number; score: number }
export interface ScoredHome extends Home { score: number }
