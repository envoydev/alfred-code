// shell-writes-words-types.mts - the shapes the calls of a function body are read into.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Body, Cand } from './shell-writes-types.mts';

export interface BodyCall { s: number; c: Cand; size: number }
export interface Calls { byName: Map<string, BodyCall[]>; read: Map<Body, Map<string, CallWords | null>>; names: Map<Body, string[]>; work: number }
// `cut`: calls stand past a cap, read by no one.
// `split`: the call's own word holds a variable no quote covers, so the shell splits what fills it.
export interface CallWords { words: { raw: string; at: number; split: boolean }[]; cut: boolean }
