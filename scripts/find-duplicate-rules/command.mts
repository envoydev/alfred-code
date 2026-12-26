// One scan, from the command line to the exit code.
import { findDuplicates } from './clusters.mts';
import { EXIT } from './constants.mts';
import { REPO, complain, readCorpus, readRegistry, say } from './effects.mts';
import { parseOptions, reportLines } from './report.mts';

// `argv` is what follows the script's name. The scan is advisory: findings never fail it.
export function scanCommand(argv: readonly string[]): number
{
    const parsed = parseOptions(argv, REPO);
    if (!parsed.ok) { complain(`find-duplicate-rules: ${parsed.problem}\n`); return EXIT.usage; }
    const { options } = parsed;
    const files = readCorpus(options.root);
    const found = findDuplicates({ files, registry: readRegistry(options.root), threshold: options.threshold, minWords: options.minWords });
    say(`${reportLines(found, files.length, options).join('\n')}\n`);
    return EXIT.clean;
}
