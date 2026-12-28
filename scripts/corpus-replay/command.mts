// One replay, from the command line to the exit code.
import path from 'node:path';
import { parseArgs } from './arguments.mts';
import { EXIT } from './constants.mts';
import { coreCount, extract, fieldBlocks, folderExists, note, replay, say, today, transcriptsUnder, writeReport } from './effects.mts';
import { countsLine, deadRoutes, fieldLines, pickJobs, reportText, routeCountLines, tableLines, tallyRoutes } from './report.mts';

// `argv` is what follows the script's name. The exit code is 1 on a usage error and when a route nobody declared never fired.
export async function replayCorpus(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv, coreCount());
  if (!parsed.ok) { note(`corpus-replay: ${parsed.problem}`); return EXIT.failed; }
  const { args } = parsed;
  const corpus = path.resolve(args.corpus);
  if (!folderExists(corpus)) { note(`corpus not found: ${corpus}`); return EXIT.failed; }

  const files = transcriptsUnder(corpus);
  note(`extracting from ${files.length} transcripts...`);
  const { jobs: all, counts } = extract(files, args);
  const jobs = pickJobs(all, args.hook, args.limit);
  note(countsLine(counts));
  note(`unique replay jobs: ${jobs.length}`);
  if (args.extractOnly) {
    for (const line of routeCountLines(jobs)) say(line);
    return EXIT.clean;
  }

  const { results, seconds } = await replay(jobs, args.jobs);
  const rows = tallyRoutes(results);
  const dead = deadRoutes(rows);
  const field = fieldBlocks(corpus);
  for (const line of [...tableLines(rows), ...fieldLines(field), '', `${rows.length} routes, ${results.length} replays in ${seconds}s. ${dead.length} dead.`]) say(line);

  if (args.out) {
    writeReport(args.out, reportText({ rows, replays: results.length, transcripts: counts.files, field, date: today() }));
    note(`wrote ${args.out}`);
  }
  return dead.length ? EXIT.failed : EXIT.clean;
}
