import { FLAG } from './constants.mts';
import type { RunOptions } from './types.mts';

function valueOf(argv: readonly string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}

export function optionsOf(argv: readonly string[]): RunOptions {
  const limit = valueOf(argv, FLAG.sampleLimit);
  return { root: valueOf(argv, FLAG.root), samplesFile: valueOf(argv, FLAG.samples), sampleLimit: limit === undefined ? undefined : Number(limit) };
}
