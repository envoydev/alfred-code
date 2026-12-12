// token tallies: a new one, a usage folded in, two merged.

import type { Tally, Usage } from './types.mts';

export function newTally(): Tally { return { input: 0, cacheCreate: 0, cacheRead: 0, output: 0, msgs: 0 }; }
export const ctxOf = (t: Tally): number => (t.msgs ? Math.round((t.input + t.cacheCreate + t.cacheRead) / t.msgs) : 0);
export function addUsage(t: Tally, u: Usage): void {
  t.input += u.input_tokens || 0;
  t.cacheCreate += u.cache_creation_input_tokens || 0;
  t.cacheRead += u.cache_read_input_tokens || 0;
  t.output += u.output_tokens || 0;
  t.msgs += 1;
}
export function mergeTally(a: Tally, b: Tally): void {
  a.input += b.input; a.cacheCreate += b.cacheCreate; a.cacheRead += b.cacheRead;
  a.output += b.output; a.msgs += b.msgs;
}
