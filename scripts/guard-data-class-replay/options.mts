// The command line, read strictly: a mistake the replay cannot read would cost a run over every transcript.
import { DEFAULT_SAMPLE_LIMIT, FLAG, FLAG_MARK, WHOLE_NUMBER } from './constants.mts';
import type { RunOptions } from './types.mts';

function valuesOf(argv: readonly string[]): Map<string, string> {
  const known: readonly string[] = Object.values(FLAG);
  const values = new Map<string, string>();
  for (let at = 0; at < argv.length; at += 2) {
    const flag = argv[at] ?? '';
    const value = argv[at + 1];
    // The argument itself is not printed: it can be a path.
    if (!known.includes(flag)) throw new Error(`unknown argument - the replay takes ${known.join(', ')}`);
    if (values.has(flag)) throw new Error(`${flag} is given twice`);
    if (value === undefined || value === '' || value.startsWith(FLAG_MARK)) throw new Error(`${flag} needs a value`);
    values.set(flag, value);
  }
  return values;
}

/**
 * The options of one run.
 * @param argv - The arguments after the script's path.
 * @returns The options, the sample limit at its default where none is given.
 * @throws An Error on an unknown flag, a flag given twice or with no value, and a sample limit that is no whole number.
 */
export function optionsOf(argv: readonly string[]): RunOptions {
  const values = valuesOf(argv);
  const limit = values.get(FLAG.sampleLimit);
  if (limit !== undefined && !WHOLE_NUMBER.test(limit)) throw new Error(`${FLAG.sampleLimit} needs a whole number`);
  return { root: values.get(FLAG.root), samplesFile: values.get(FLAG.samples), sampleLimit: limit === undefined ? DEFAULT_SAMPLE_LIMIT : Number(limit) };
}
