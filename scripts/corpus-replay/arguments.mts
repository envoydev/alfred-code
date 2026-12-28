// The command line of a replay. Pure.
import { DEFAULT_CORPUS, DEFAULT_STOPS, FLAG } from './constants.mts';
import type { ParsedArgs, ReplayArgs } from './types.mts';

// `cores` is the default number of replays at once. A flag it does not know is a problem, never skipped: a mistyped
// `--hook` would replay the whole corpus.
export function parseArgs(argv: readonly string[], cores: number): ParsedArgs {
  const args: ReplayArgs = { corpus: DEFAULT_CORPUS, jobs: cores, stops: DEFAULT_STOPS, limit: 0 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === FLAG.corpus) args.corpus = argv[++i] ?? '';
    else if (flag === FLAG.out) args.out = argv[++i];
    else if (flag === FLAG.jobs) args.jobs = Number(argv[++i]) || 1;
    else if (flag === FLAG.hook) args.hook = argv[++i];
    else if (flag === FLAG.stops) args.stops = Number(argv[++i]) || 0;
    else if (flag === FLAG.limit) args.limit = Number(argv[++i]) || 0;
    else if (flag === FLAG.extractOnly) args.extractOnly = true;
    else return { ok: false, problem: `unknown argument ${flag}` };
  }
  return args.corpus ? { ok: true, args } : { ok: false, problem: `${FLAG.corpus} needs a folder` };
}
