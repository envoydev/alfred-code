// The command line, read strictly: a mistake the replay cannot read would cost a run over every transcript.
import { flagValues } from '../core/flag-values.mts';
import { DEFAULT_SAMPLE_LIMIT, FLAG, WHOLE_NUMBER } from './constants.mts';
import type { RunOptions } from './types.mts';

const KNOWN: readonly string[] = Object.values(FLAG);

/**
 * The options of one run.
 * @param argv - The arguments after the script's path.
 * @returns The options, the sample limit at its default where none is given.
 * @throws An Error on an unknown flag, a flag given twice or with no value, and a sample limit that is no whole number.
 */
export function optionsOf(argv: readonly string[]): RunOptions {
  // The argument itself is not printed: it can be a path.
  const values = flagValues(argv, KNOWN, () => `unknown argument - the replay takes ${KNOWN.join(', ')}`);
  const limit = values.get(FLAG.sampleLimit);
  if (limit !== undefined && !WHOLE_NUMBER.test(limit)) throw new Error(`${FLAG.sampleLimit} needs a whole number`);
  return { root: values.get(FLAG.root), samplesFile: values.get(FLAG.samples), sampleLimit: limit === undefined ? DEFAULT_SAMPLE_LIMIT : Number(limit) };
}
